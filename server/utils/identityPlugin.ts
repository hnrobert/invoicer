import { createHmac, timingSafeEqual } from "node:crypto";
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
 *   POST/GET /identity/signup-intent      the sign-up step the visitor is
 *                                         in: which username or e-mail they
 *                                         want to register with
 *   POST /identity/signup-cancel          leave that step again
 *   POST /identity/signup                 finish that sign-up
 *
 * Why signup-intent: the sign-in page unfolds into a registration step once
 * the identifier turns out to be new. That step is a server-side state, not
 * something the browser merely displays — a signed cookie remembers the
 * identifier, so a reload lands back in the step, the identifier is fixed
 * server-side (the form only sends the missing half and the password), and
 * /identity/signup refuses anyone who skipped straight to it.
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
/** How long the visitor may sit in the registration step. */
const INTENT_TTL_MS = 30 * 60 * 1000;
const INTENT_COOKIE = "invoicer.signup_intent";

type Intent = {
  /** What the visitor typed, lower-cased. */
  identifier: string;
  /** Which kind of identifier it is. */
  kind: "username" | "email";
  /** Unix ms after which the intent is ignored. */
  expiresAt: number;
};

const b64url = (buf: Buffer | string) => Buffer.from(buf).toString("base64url");
const hmac = (secret: string, data: string) =>
  createHmac("sha256", secret).update(data).digest("base64url");

function packIntent(intent: Intent, secret: string): string {
  const body = b64url(JSON.stringify(intent));
  return `${body}.${hmac(secret, body)}`;
}

/** The intent a cookie carries, or null when it is missing, tampered with or expired. */
function unpackIntent(
  cookie: string | undefined,
  secret: string,
  now = Date.now(),
): Intent | null {
  if (!cookie) return null;
  const [body, sig] = cookie.split(".");
  if (!body || !sig) return null;
  const expected = hmac(secret, body);
  if (
    sig.length !== expected.length ||
    !timingSafeEqual(Buffer.from(sig), Buffer.from(expected))
  )
    return null;
  try {
    const intent = JSON.parse(
      Buffer.from(body, "base64url").toString(),
    ) as Intent;
    if (
      typeof intent.identifier !== "string" ||
      (intent.kind !== "username" && intent.kind !== "email") ||
      typeof intent.expiresAt !== "number" ||
      intent.expiresAt < now
    )
      return null;
    return intent;
  } catch {
    return null;
  }
}

/** Attributes of the intent cookie; scoped to the /identity endpoints. */
function intentCookieOptions(
  ctx: { context: { baseURL: string } },
  maxAge: number,
) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: ctx.context.baseURL.startsWith("https://"),
    path:
      new URL(ctx.context.baseURL).pathname.replace(/\/$/, "") + "/identity",
    maxAge,
  };
}

const INTENT_EXPIRED_MSG =
  "Your sign-up step has expired — start again on the sign-in page.";
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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

      "identity/signup-intent": createAuthEndpoint(
        "/identity/signup-intent",
        { method: ["POST", "GET"], requireHeaders: true },
        async (ctx) => {
          const secret = ctx.context.secret;
          const clear = () =>
            ctx.setCookie(INTENT_COOKIE, "", intentCookieOptions(ctx, 0));

          if (ctx.request?.method === "GET") {
            const intent = unpackIntent(
              ctx.getCookie(INTENT_COOKIE) ?? undefined,
              secret,
            );
            if (!intent) return { intent: null };
            // the account may have been created meanwhile (another tab)
            const exists =
              intent.kind === "email"
                ? !!(await findEmailOwner(intent.identifier))
                : !!(await sqlGet<{ id: string }>(
                    'SELECT id FROM "user" WHERE lower(name) = $1 LIMIT 1',
                    [intent.identifier],
                  ));
            if (exists) {
              clear();
              return { intent: null };
            }
            return { intent };
          }

          // POST: enter the registration step for this identifier
          const identifier = String(
            (ctx.body as { identifier?: unknown } | undefined)?.identifier ??
              "",
          )
            .trim()
            .toLowerCase()
            .slice(0, 80);
          const kind: Intent["kind"] | null = identifier.includes("@")
            ? EMAIL_RE.test(identifier)
              ? "email"
              : null
            : isValidUsername(identifier)
              ? "username"
              : null;
          if (!kind) {
            throw new APIError("BAD_REQUEST", { message: USERNAME_MSG });
          }
          const intent: Intent = {
            identifier,
            kind,
            expiresAt: Date.now() + INTENT_TTL_MS,
          };
          ctx.setCookie(
            INTENT_COOKIE,
            packIntent(intent, secret),
            intentCookieOptions(ctx, Math.round(INTENT_TTL_MS / 1000)),
          );
          return { intent };
        },
      ),

      "identity/signup-cancel": createAuthEndpoint(
        "/identity/signup-cancel",
        { method: "POST", requireHeaders: true },
        async (ctx) => {
          ctx.setCookie(INTENT_COOKIE, "", intentCookieOptions(ctx, 0));
          return { ok: true };
        },
      ),

      "identity/signup": createAuthEndpoint(
        "/identity/signup",
        { method: "POST" },
        async (ctx) => {
          const intent = unpackIntent(
            ctx.getCookie(INTENT_COOKIE) ?? undefined,
            ctx.context.secret,
          );
          if (!intent) {
            throw new APIError("FORBIDDEN", { message: INTENT_EXPIRED_MSG });
          }
          const body = (ctx.body ?? {}) as {
            username?: unknown;
            email?: unknown;
            password?: unknown;
          };
          // the identifier the step was entered with is fixed; the form only
          // supplies the other half
          const name =
            intent.kind === "username"
              ? intent.identifier
              : typeof body.username === "string"
                ? body.username.trim()
                : "";
          const email =
            intent.kind === "email"
              ? intent.identifier
              : typeof body.email === "string"
                ? body.email.trim().toLowerCase()
                : "";
          const password =
            typeof body.password === "string" ? body.password : "";
          if (!isValidUsername(name)) {
            throw new APIError("BAD_REQUEST", { message: USERNAME_MSG });
          }
          if (!EMAIL_RE.test(email)) {
            throw new APIError("BAD_REQUEST", { message: "Invalid e-mail" });
          }
          if (password.length < 8 || password.length > 128) {
            throw new APIError("BAD_REQUEST", {
              message: "Password must be 8–128 characters",
            });
          }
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
          // Mirrors better-auth's own signUpEmail (same credential-account
          // shape, same session cookie).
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
          const session = await ctx.context.internalAdapter.createSession(
            createdUser.id,
          );
          if (!session) {
            throw new APIError("INTERNAL_SERVER_ERROR", {
              message: "Sign-in failed after sign-up",
            });
          }
          await setSessionCookie(ctx, { session, user: createdUser });
          ctx.setCookie(INTENT_COOKIE, "", intentCookieOptions(ctx, 0));
          return { ok: true };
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
