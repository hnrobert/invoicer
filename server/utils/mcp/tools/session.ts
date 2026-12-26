// whoami / login / logout — the session tools of the MCP endpoint.
import { McpError, ErrorCode } from "@modelcontextprotocol/sdk/types.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { auth } from "#server/utils/auth";
import {
  primaryForLogin,
  primaryForLoginIdentifier,
} from "#server/utils/emails";
import { logAudit } from "#server/utils/audit";
import { tool } from "../errors";
import { mcpContext } from "../context";
import {
  loginAllowed,
  loginRetryAfter,
  recordLoginFailure,
} from "../loginLimiter";

const publicUser = (u: {
  id: string;
  name: string;
  displayName?: string | null;
  email: string;
}) => ({
  id: u.id,
  username: u.name,
  displayName: u.displayName || u.name,
  email: u.email,
});

export function registerSessionTools(server: McpServer): void {
  tool(
    server,
    "whoami",
    {
      description:
        "Who you are acting as on this site, and how you are signed in. Call this first.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => {
      const ctx = mcpContext();
      if (!ctx.user) return { user: null, signedIn: false };
      return {
        signedIn: true,
        via: ctx.via,
        user: publicUser(ctx.user),
      };
    },
  );

  tool(
    server,
    "login",
    {
      description:
        "Sign in with the site username (or e-mail) and password. The sign-in lasts for this MCP connection only; it is lost when the connection or the server restarts. For scripts and long use, prefer a personal access token from Settings → 访问令牌, sent as `Authorization: Bearer <token>`.",
      inputSchema: {
        identifier: z.string().min(1).describe("Username or e-mail"),
        password: z.string().min(1).describe("Password"),
      },
    },
    async ({ identifier, password }) => {
      const ctx = mcpContext();
      if (!ctx.session) {
        throw new McpError(
          ErrorCode.InvalidParams,
          "This client keeps no MCP session, so a login cannot be stored. Send a personal access token instead.",
        );
      }
      const id = identifier.trim().toLowerCase();
      const keys = [`ip:${ctx.ip}`, `id:${id}`];
      if (!loginAllowed(...keys)) {
        throw new McpError(
          ErrorCode.InvalidParams,
          `Too many sign-in attempts. Retry in ${loginRetryAfter(...keys)} s.`,
        );
      }
      // the same identifier handling as the sign-in page: a username, or a
      // linked secondary e-mail, maps to the account's primary e-mail
      const typed = identifier.trim();
      const email =
        (await primaryForLoginIdentifier(typed)) ??
        (await primaryForLogin(typed)) ??
        typed;
      const res = await auth.handler(
        new Request(`${ctx.baseUrl}/api/auth/sign-in/email`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ email, password }),
        }),
      );
      if (!res.ok) {
        recordLoginFailure(...keys);
        logAudit({ actorId: "-", action: "mcp.login_failed", target: id });
        throw new McpError(
          ErrorCode.InvalidParams,
          "Wrong username or password",
        );
      }
      // the session cookie Better Auth just issued, as the `name=value` pair
      const cookie = res.headers
        .getSetCookie()
        .map((c) => c.split(";")[0] ?? "")
        .find((c) => /better-auth\.session_token=/.test(c));
      if (!cookie) {
        throw new McpError(
          ErrorCode.InternalError,
          "The sign-in gave no session; the server log has the details.",
        );
      }
      const session = await auth.api.getSession({
        headers: new Headers({ cookie }),
      });
      if (!session?.user) {
        throw new McpError(
          ErrorCode.InternalError,
          "The session could not be read back",
        );
      }
      ctx.session.cookie = cookie;
      ctx.user = session.user;
      ctx.via = "login";
      logAudit({ actorId: session.user.id, action: "mcp.login" });
      return { signedIn: true, via: "login", user: publicUser(session.user) };
    },
  );

  tool(
    server,
    "logout",
    {
      description: "End the sign-in made with `login` on this connection.",
      inputSchema: {},
    },
    async () => {
      const ctx = mcpContext();
      if (ctx.session?.cookie) {
        await auth.api
          .signOut({ headers: new Headers({ cookie: ctx.session.cookie }) })
          .catch(() => {});
        ctx.session.cookie = null;
      }
      ctx.user = null;
      ctx.via = null;
      return { signedIn: false };
    },
  );
}
