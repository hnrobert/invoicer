import { AsyncLocalStorage } from "node:async_hooks";
import { sendOrgInvitationMail } from "./orgInvitationMail";
import { randomBytes } from "node:crypto";
import { Pool } from "pg";
import { betterAuth } from "better-auth";
import { wechat } from "better-auth/social-providers";
import { organization } from "better-auth/plugins";
import {
  adminAc,
  memberAc,
  ownerAc,
} from "better-auth/plugins/organization/access";
import { passkeyPlugin } from "./passkeyPlugin";
import { identityPlugin } from "./identityPlugin";

const githubId = process.env.GITHUB_CLIENT_ID;
const githubSecret = process.env.GITHUB_CLIENT_SECRET;
const wechatAppId = process.env.WECHAT_APP_ID;
const wechatAppSecret = process.env.WECHAT_APP_SECRET;

// Better Auth instance. This file is deliberately self-contained (no Nuxt
// aliases, no runtimeConfig) so the Better Auth CLI can load it directly to
// generate/migrate tables: `npx auth@latest migrate --config server/utils/auth.ts`.
//
// better-auth shares the app's PostgreSQL database (a node-postgres Pool —
// natively accepted as better-auth's database adapter). Its tables
// (user/session/account/verification + organization plugin) are created by the
// Init migration in server/migrations/, quoted camelCase identifiers included.

export const authDb = new Pool({
  connectionString:
    process.env.DATABASE_URL ||
    "postgres://invoicer:invoicer@localhost:15432/invoicer",
  // auth flows + raw cross-table reads stay well under this
  max: 10,
});

/** Run a raw query and return all rows (success of better-sqlite3's .all()). */
export async function sqlAll<T = Record<string, unknown>>(
  sql: string,
  params: unknown[] = [],
): Promise<T[]> {
  try {
    const res = await authDb.query(sql, params);
    return res.rows as T[];
  } catch (e) {
    console.error(`[auth:db] ${sql.slice(0, 60)} →`, e);
    throw e;
  }
}

/** Run a raw query and return the first row, or undefined (as .get()). */
export async function sqlGet<T = Record<string, unknown>>(
  sql: string,
  params: unknown[] = [],
): Promise<T | undefined> {
  try {
    const res = await authDb.query(sql, params);
    return res.rows[0] as T | undefined;
  } catch (e) {
    console.error(`[auth:db] ${sql.slice(0, 60)} →`, e);
    throw e;
  }
}

/** Run a raw mutating statement (as .run()); returns the pg result. */
export async function sqlRun(
  sql: string,
  params: unknown[] = [],
): Promise<void> {
  try {
    await authDb.query(sql, params);
  } catch (e) {
    console.error(`[auth:db] ${sql.slice(0, 60)} →`, e);
    throw e;
  }
}

/**
 * The public GitHub profile — GET /user only, with no `user:email` scope, so
 * the e-mail endpoints are never touched. Only the account id (identity) and
 * the display name / avatar are read.
 */
async function githubProfile(tokens: {
  accessToken?: string;
}): Promise<{ id: string; name: string; image?: string } | null> {
  const token = tokens.accessToken;
  if (!token) return null;
  try {
    const r = await fetch("https://api.github.com/user", {
      headers: { Authorization: `Bearer ${token}`, "User-Agent": "invoicer" },
      signal: AbortSignal.timeout(15_000),
    });
    if (!r.ok) return null;
    const u = (await r.json()) as {
      id?: number | string;
      name?: string | null;
      login?: string;
      avatar_url?: string;
    };
    if (u.id == null) return null;
    return {
      id: String(u.id),
      name: u.name || u.login || "github",
      image: u.avatar_url || undefined,
    };
  } catch (e) {
    console.error("[auth:github] profile fetch failed", e);
    return null;
  }
}

/**
 * Park a social identity that signed in successfully but has no account here.
 * We never auto-create a user from a social login (the e-mail a provider
 * reports is not ours to treat as an identity, and the user still needs a
 * username + password), so the identity waits in Better Auth's own
 * `verification` table under a single-use random token; /register?gh=<token>
 * consumes it. Tokens expire after 10 minutes.
 */
const PARK_TTL_MS = 10 * 60_000;
const PARK_PREFIX = "oauth-park:";
async function parkIdentity(
  providerId: "github" | "wechat",
  accountId: string,
  name: string,
): Promise<string> {
  const token = randomBytes(24).toString("base64url");
  await sqlRun(
    'INSERT INTO "verification" (id, identifier, value, "expiresAt", "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, $5, $5)',
    [
      randomBytes(12).toString("hex"),
      PARK_PREFIX + token,
      JSON.stringify({ providerId, accountId, name: name.slice(0, 80) }),
      new Date(Date.now() + PARK_TTL_MS),
      new Date(),
    ],
  );
  return token;
}

/** Take the parked identity for a token — once; expired tokens are dropped. */
export async function takeParkedIdentity(
  token: string,
): Promise<{ providerId: "github" | "wechat"; accountId: string } | null> {
  if (!/^[A-Za-z0-9_-]{16,80}$/.test(token)) return null;
  const row = await sqlGet<{ value: string; expiresAt: Date }>(
    'DELETE FROM "verification" WHERE identifier = $1 RETURNING value, "expiresAt"',
    [PARK_PREFIX + token],
  );
  if (!row) return null;
  if (new Date(row.expiresAt).getTime() < Date.now()) return null;
  try {
    const v = JSON.parse(row.value);
    return v.providerId === "github" || v.providerId === "wechat"
      ? { providerId: v.providerId, accountId: String(v.accountId) }
      : null;
  } catch {
    return null;
  }
}

/**
 * Per-request hand-off between a social OAuth callback and `getUserInfo`: the
 * forwarding layer runs `auth.handler(req)` inside `withOAuthState(state, …)`,
 * so `getUserInfo` — called by better-auth within that same call chain — can
 * key the token of the identity it parks by THIS callback's OAuth state.
 * Keyed per request (never a single "latest" slot), so two people signing in
 * with unregistered accounts at the same moment cannot cross tokens.
 */
const oauthStateCtx = new AsyncLocalStorage<string>();
export function withOAuthState<T>(state: string, fn: () => Promise<T>) {
  return oauthStateCtx.run(state, fn);
}
function currentOAuthState(): string | undefined {
  return oauthStateCtx.getStore();
}

/** OAuth state → token of the identity parked during that callback. */
const parkedByState = new Map<string, { token: string; at: number }>();
function parkTokenByState(state: string, token: string): void {
  parkedByState.set(state, { token, at: Date.now() });
  if (parkedByState.size > 1000) {
    const cutoff = Date.now() - 15 * 60_000;
    for (const [k, v] of parkedByState)
      if (v.at < cutoff) parkedByState.delete(k);
  }
}
export function takeParkedToken(state: string): string | null {
  const v = parkedByState.get(state);
  parkedByState.delete(state);
  if (!v || Date.now() - v.at > 15 * 60_000) return null;
  return v.token;
}

/**
 * A social OAuth callback (GitHub / WeChat), as served by this site.
 * better-auth keys the sign-in on the provider account id only; when that
 * account is not linked here it refuses with a redirect to its /error page —
 * "account_not_linked" when a local user already holds that e-mail,
 * "signup_disabled" otherwise. That hop
 * is rewritten into the normal sign-up page, carrying the token of the
 * identity parked during THIS callback (the OAuth state cookie identifies it
 * — see withOAuthState). A linked account never gets here: it is signed in.
 */
export async function handleSocialCallback(
  state: string,
  req: Request,
): Promise<Response> {
  const res = await withOAuthState(state, () => auth.handler(req));
  const loc = res.headers.get("location") ?? "";
  // account_not_linked → the e-mail is already a local user's (implicit
  // linking is off); signup_disabled → no local user holds it. Both mean
  // "this social identity has no account here".
  const isRefused =
    res.status >= 300 &&
    res.status < 400 &&
    (loc.includes("error=account_not_linked") ||
      loc.includes("error=signup_disabled"));
  if (!isRefused) return res;
  const token = takeParkedToken(state);
  console.log(
    `[auth:social] refused sign-up → state ${state ? state.slice(0, 8) + "…" : "(empty)"} | parked token ${token ? "found" : "NOT found"}`,
  );
  if (!token) return res;
  const headers = new Headers(res.headers);
  headers.set("location", `/register?gh=${encodeURIComponent(token)}`);
  return new Response(null, { status: 302, headers });
}

export const auth = betterAuth({
  // Identity fields edited under Settings → Profile (grouped together) and
  // consumed by the UNNC claim-form export: real name (姓名, distinct from
  // the sign-up username) + contact phone (联系电话).
  user: {
    additionalFields: {
      displayName: { type: "string", input: true, required: false },
      phone: { type: "string", input: true, required: false },
      chineseId: { type: "string", input: true, required: false },
    },
  },
  database: authDb,
  baseURL:
    process.env.BETTER_AUTH_URL ||
    process.env.SITE_URL ||
    "http://localhost:10752",
  // ≥32 chars required by better-auth. `BETTER_AUTH_SECRET` must be set in
  // production (see docker-compose.yml); the long default is dev-only.
  secret:
    process.env.BETTER_AUTH_SECRET ||
    "invoicer-dev-better-auth-secret-replace-in-prod-0123456789",
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 8,
    maxPasswordLength: 128,
    requireEmailVerification: false, // self-hosted; no mail verification loop yet
    autoSignIn: true, // sign the user in immediately after sign-up
  },
  // OAuth providers — both GitHub and WeChat are built-in Better Auth providers
  // (callbacks at /api/auth/callback/<provider>). WeChat is non-standard OAuth2
  // (authorize needs `appid` not `client_id` + a `#wechat_redirect` fragment; the
  // token & userinfo endpoints are GET-based; no email is returned — identity is
  // the per-app openid / cross-app unionid), and Better Auth's built-in provider
  // handles all of that, so we use it directly rather than the genericOAuth
  // plugin. Each is only enabled when its credentials are present, so
  // dev/missing-config does not crash.
  socialProviders: {
    ...(githubId && githubSecret
      ? {
          github: {
            clientId: githubId,
            clientSecret: githubSecret,
            // Do not ask for the e-mail address: identity is the account id
            // and the user types their own e-mail on the sign-up form.
            // better-auth's github provider always STARTS from the default
            // `["read:user", "user:email"]` and merely APPENDS `scope` to it,
            // so the default has to be switched off explicitly.
            disableDefaultScope: true,
            scope: ["read:user"],
            // Blocks better-auth's "nobody holds this e-mail → create a user"
            // branch. The other branch (e-mail already held by a local user)
            // is blocked by accountLinking.disableImplicitLinking below. BOTH
            // are needed: they guard different branches of handleOAuthUserInfo,
            // and a provider with neither lets a first-time social sign-in
            // create an account without the sign-up form.
            disableSignUp: true,
            // GitHub sign-in keys ONLY on the GitHub account id. We do NOT
            // ask for the `user:email` scope and never read the address:
            // identity is the account id, and the user types their own
            // e-mail on the sign-up form. One person may own several GitHub
            // accounts; each is a separate login here.
            //
            //   linked (providerId, accountId) → normal sign-in
            //   not linked → NEVER merged into another account and no user is
            //     created. The identity is parked and the browser is sent to
            //     /register (see handleSocialCallback + api/auth/[...all].ts).
            //
            // better-auth REQUIRES a non-empty `user.email` (it redirects with
            // email_not_found otherwise), so hand it a synthetic address
            // derived from the id — the same thing its own WeChat provider
            // does (`<openid>@wechat.invalid`). It cannot collide with a real
            // account, and the by-e-mail merge is disabled anyway.
            getUserInfo: async (tokens) => {
              const profile = await githubProfile(tokens);
              if (!profile) return null;
              const githubIdNum = profile.id;
              const linked = await sqlGet<{ id: string }>(
                'SELECT id FROM "account" WHERE "providerId" = \'github\' AND "accountId" = $1 LIMIT 1',
                [githubIdNum],
              );
              if (!linked) {
                const token = await parkIdentity(
                  "github",
                  githubIdNum,
                  profile.name ?? "github",
                );
                // Hand the token to the forwarding layer, which is running
                // this very call inside withOAuthState(…).
                const state = currentOAuthState();
                if (state) parkTokenByState(state, token);
              }
              return {
                user: {
                  id: githubIdNum,
                  name: profile.name ?? "github",
                  email: `${githubIdNum}@github.invalid`,
                  emailVerified: false,
                  image: profile.image,
                },
                data: profile,
              };
            },
          },
        }
      : {}),
    ...(wechatAppId && wechatAppSecret
      ? {
          wechat: {
            clientId: wechatAppId,
            clientSecret: wechatAppSecret,
            // Same rule as GitHub: identity is the WeChat account id, and an
            // unlinked identity is parked for the normal sign-up page instead
            // of creating a user. WeChat reports no e-mail at all, so nothing
            // here ever touches the site's e-mail accounts.
            getUserInfo: async (tokens) => {
              const res = await wechat({
                clientId: wechatAppId,
                clientSecret: wechatAppSecret,
              }).getUserInfo(tokens);
              const id = res?.user?.id;
              if (id == null) return res;
              const linked = await sqlGet<{ id: string }>(
                'SELECT id FROM "account" WHERE "providerId" = \'wechat\' AND "accountId" = $1 LIMIT 1',
                [String(id)],
              );
              if (!linked)
                await parkIdentity(
                  "wechat",
                  String(id),
                  res?.user?.name ?? "wechat",
                );
              return res;
            },
          },
        }
      : {}),
  },
  // Account linking. NOTE the nesting: better-auth reads these under
  // `account.accountLinking` — a top-level `accountLinking` key is silently
  // ignored (which is how by-e-mail merging stayed on here for so long).
  account: {
    accountLinking: {
      enabled: true,
      trustedProviders: ["github", "wechat"],
      // WeChat returns NO e-mail (identity is the per-app openid / cross-app
      // unionid), so an e-mail-less profile must be accepted.
      allowDifferentEmails: true,
      // An e-mail is NOT an identity: a GitHub account that was never linked
      // here must not be merged into whichever local user holds the same
      // address. With this on, better-auth resolves a social sign-in by
      // (providerId, accountId) ONLY; an unlinked identity is refused with
      // "account_not_linked", which the GitHub callback turns into the normal
      // sign-up flow (see handleSocialCallback).
      disableImplicitLinking: true,
    },
  },
  session: {
    expiresIn: 60 * 60 * 24 * 7, // 7 days
    updateAge: 60 * 60 * 24, // refresh the cookie once per day
    cookieCache: {
      enabled: true,
      maxAge: 5 * 60, // trust the cookie for session reads up to 5 min
    },
  },
  // Trusted origins for the cross-origin OAuth/CSRF checks (added to in #15).
  trustedOrigins: [
    "http://localhost:10752",
    process.env.BETTER_AUTH_URL || "",
    process.env.SITE_URL || "",
  ].filter(Boolean),
  // Plugins:
  //   organization() — GitHub-like orgs: owner/admin/member roles, 48h
  //   invitations. Routes mount under /api/auth/organization/*.
  plugins: [
    organization({
      // Any registered user can create organizations (personal + org scope).
      allowUserToCreateOrganization: true,
      // Invitation links expire after 48 hours.
      invitationExpiresIn: 60 * 60 * 48,
      // We run without email verification (self-hosted, no SMTP verification
      // loop), so email-matched invitations must not require a verified email —
      // otherwise invitees can never see or accept their invitations.
      requireEmailVerificationOnInvitation: false,
      // The invitee gets a mail; the invitation is also listed in the UI
      // (pending invites) for an account that already exists. A mail failure
      // must not fail the invitation itself.
      sendInvitationEmail: async (data) => {
        try {
          await sendOrgInvitationMail(data);
        } catch (e) {
          console.error("[org] invitation e-mail not sent:", e);
        }
      },
      // Register the app-level tiers beyond Better Auth's defaults
      // (admin/owner/member). Without this, invite-member and
      // update-member-role reject the role with ROLE_NOT_FOUND. All app
      // permissions are enforced by resolveCampaignRights (campaign.ts);
      // these statements only gate Better Auth's OWN org endpoints, so the
      // tiers get member-level privileges there (the least it grants).
      roles: {
        owner: ownerAc,
        admin: adminAc,
        member: memberAc,
        editor: memberAc,
        reviewer: memberAc,
        supervisor: memberAc,
        viewer: memberAc,
      },
    }),
    passkeyPlugin(),
    identityPlugin(),
  ],
  // We deliberately do not run an email-verification loop. To keep the trust
  // model consistent and unblock email-gated Better Auth features (notably the
  // organization "pending invitations" list, which hard-requires emailVerified),
  // every newly created user is treated as verified. Remove this hook if/when
  // real email verification is wired up.
  databaseHooks: {
    user: {
      create: {
        before: async () => ({ data: { emailVerified: true } }),
      },
    },
  },
});

/** better-auth's inferred session user — used to type the client + API responses. */
export type SessionUser = typeof auth.$Infer.Session.user;
