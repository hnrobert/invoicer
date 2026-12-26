// POST /mcp — the MCP endpoint (Streamable HTTP, one JSON response per
// request). A client that keeps the session id can sign in with the `login`
// tool; any client can send a personal access token instead. GET (the
// server-to-client stream) is not supported, so no connection stays open.
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";
import { auth, type SessionUser } from "#server/utils/auth";
import {
  bearerFromHeader,
  userForAccessToken,
} from "#server/utils/accessTokens";
import { runWithMcpContext, type McpAuthVia } from "#server/utils/mcp/context";
import {
  closeSession,
  createSession,
  findSession,
  registerSession,
  sweepSessions,
} from "#server/utils/mcp/registry";

const JSON_TYPES = new Set(["application/json", "text/event-stream"]);

/** Idle MCP connections are dropped now and then. */
let sweeper: ReturnType<typeof setInterval> | null = null;
function ensureSweeper(ttlMs: number): void {
  if (sweeper) return;
  sweeper = setInterval(() => void sweepSessions(ttlMs), 10 * 60_000);
  sweeper.unref();
}

/**
 * Who is calling: the Bearer token when it is a valid access token, else the
 * sign-in made with `login` on this connection, else nobody. A Bearer value
 * that did not authenticate is not an error here — the caller is anonymous,
 * and the 401 below says whether a token was refused.
 */
async function resolveAuth(
  event: Parameters<typeof bearerFromHeader>[0],
  sessionCookie: string | null,
): Promise<{ user: SessionUser; via: McpAuthVia } | null> {
  const bearer = bearerFromHeader(event);
  if (bearer?.startsWith("inv_")) {
    const user = await userForAccessToken(bearer);
    if (user) return { user, via: "token" };
  }
  if (sessionCookie) {
    const s = await auth.api.getSession({
      headers: new Headers({ cookie: sessionCookie }),
    });
    if (s?.user) return { user: s.user, via: "login" };
  }
  return null;
}

/** Tools a caller may use without signing in; every other tool needs a user. */
const ANONYMOUS_TOOLS = new Set(["whoami", "login", "logout"]);

interface RpcMessage {
  method?: string;
  params?: { name?: string };
  id?: unknown;
}

/**
 * The first message in the body that needs a signed-in user: a `tools/call`
 * of anything but the session tools. Answering it with 401 is what makes an
 * MCP client open the browser for the OAuth sign-in.
 */
function needsSignIn(message: unknown): RpcMessage | null {
  const items = (Array.isArray(message) ? message : [message]) as RpcMessage[];
  return (
    items.find(
      (m) =>
        m &&
        m.method === "tools/call" &&
        !ANONYMOUS_TOOLS.has(String(m.params?.name)),
    ) ?? null
  );
}

/** RFC 9728 / MCP Authorization: 401 with the metadata URL, so the client knows where to sign in. */
function unauthorized(
  rpc: RpcMessage,
  baseUrl: string,
  tokenRejected: boolean,
): Response {
  const metadata = `${baseUrl}/.well-known/oauth-protected-resource`;
  const challenge = tokenRejected
    ? `Bearer error="invalid_token", error_description="The access token is invalid or expired", resource_metadata="${metadata}"`
    : `Bearer resource_metadata="${metadata}"`;
  return new Response(
    JSON.stringify({
      jsonrpc: "2.0",
      id: rpc.id ?? null,
      error: {
        code: -32001,
        message:
          "Not signed in. Sign in through the browser, or send a personal access token as `Authorization: Bearer <token>`.",
      },
    }),
    {
      status: 401,
      headers: {
        "content-type": "application/json",
        "www-authenticate": challenge,
        "cache-control": "no-store",
      },
    },
  );
}

export default defineEventHandler(async (event) => {
  const runtime = useRuntimeConfig(event);
  ensureSweeper(runtime.mcp.sessionTtlMs);
  const baseUrl = publicBaseUrl();

  const method = event.method.toUpperCase();
  setHeader(event, "Cache-Control", "no-store");
  if (method === "GET") {
    setHeader(event, "Allow", "POST, DELETE");
    throw createError({
      statusCode: 405,
      statusMessage: "Server-initiated streams are not supported",
    });
  }
  if (method !== "POST" && method !== "DELETE") {
    setHeader(event, "Allow", "POST, DELETE");
    throw createError({ statusCode: 405, statusMessage: "Method not allowed" });
  }

  const sid = getHeader(event, "mcp-session-id");
  const existing = sid ? findSession(sid) : undefined;

  if (method === "DELETE") {
    if (!existing) {
      throw createError({ statusCode: 404, statusMessage: "Unknown session" });
    }
    await closeSession(existing);
    setResponseStatus(event, 204);
    return;
  }

  // POST: one JSON-RPC message (or a batch of them) in the body
  const type = (getHeader(event, "content-type") ?? "")
    .split(";")[0]!
    .trim()
    .toLowerCase();
  if (!JSON_TYPES.has(type)) {
    throw createError({
      statusCode: 415,
      statusMessage: "Content-Type must be application/json",
    });
  }
  const raw = await readRawBody(event, false);
  if (!raw?.length) {
    throw createError({ statusCode: 400, statusMessage: "Empty body" });
  }
  if (raw.length > runtime.mcp.bodyBytes) {
    throw createError({ statusCode: 413, statusMessage: "Body too large" });
  }
  let message: unknown;
  try {
    message = JSON.parse(raw.toString("utf8"));
  } catch {
    throw createError({ statusCode: 400, statusMessage: "Invalid JSON" });
  }
  const initializing = isInitializeRequest(message);
  if (!existing && !initializing) {
    throw createError({
      statusCode: sid ? 404 : 400,
      statusMessage: sid
        ? "Unknown or expired MCP session — send initialize again"
        : "Missing MCP session — send initialize first",
    });
  }
  const session = existing ?? (await createSession());

  const auth = await resolveAuth(event, session.cookie);
  // before a session exists the caller can only initialise; afterwards a
  // tool that needs a user is refused with 401 rather than a tool error
  const gated = auth ? null : needsSignIn(message);
  if (gated) {
    const rejected = !!bearerFromHeader(event);
    if (!existing) registerSession(session);
    return unauthorized(gated, baseUrl, rejected);
  }
  const ip =
    getRequestIP(event, {
      xForwardedFor: process.env.TRUST_PROXY === "1",
    }) ?? "";
  // a fresh Request: only what the transport needs, none of the caller's other headers
  const request = new Request(`${baseUrl}/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...(existing ? { "mcp-session-id": existing.id } : {}),
    },
    body: raw.toString("utf8"),
  });
  const res = await runWithMcpContext(
    {
      session,
      user: auth?.user ?? null,
      via: auth?.via ?? null,
      ip,
      limits: {
        inlineFileBytes: runtime.mcp.inlineFileBytes,
        urlFileBytes: runtime.mcp.urlFileBytes,
      },
      baseUrl,
    },
    () => session.transport.handleRequest(request),
  );
  // `initialize` is where the transport issues the session id
  if (!existing) registerSession(session);
  if (session.id) res.headers.set("mcp-session-id", session.id);
  return res;
});
