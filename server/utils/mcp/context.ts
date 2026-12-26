/**
 * Who is calling the MCP endpoint, for the duration of one HTTP request.
 * Tools run inside `runWithMcpContext`; `requireUser` hands them the caller
 * or explains how to sign in. Bearer-token callers and `login` callers look
 * the same to the tools — a user and where the request came from.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { McpError, ErrorCode } from "@modelcontextprotocol/sdk/types.js";
import type { SessionUser } from "../auth";
import type { McpSession } from "./registry";

export type McpAuthVia = "token" | "login";

export interface McpRequestContext {
  /** The MCP connection, when the client keeps one (a `login` is stored in it). */
  session: McpSession | null;
  user: SessionUser | null;
  via: McpAuthVia | null;
  /** Caller's address, for the sign-in rate limit. */
  ip: string;
  /** File size limits and the site's public address, from runtime config. */
  limits: { inlineFileBytes: number; urlFileBytes: number };
  baseUrl: string;
}

export const NOT_SIGNED_IN =
  "Not signed in. Send a personal access token as `Authorization: Bearer <token>`, or call the `login` tool.";

const ANONYMOUS: McpRequestContext = {
  session: null,
  user: null,
  via: null,
  ip: "",
  limits: { inlineFileBytes: 0, urlFileBytes: 0 },
  baseUrl: "",
};

const storage = new AsyncLocalStorage<McpRequestContext>();

export function mcpContext(): McpRequestContext {
  return storage.getStore() ?? ANONYMOUS;
}

export function runWithMcpContext<T>(
  ctx: McpRequestContext,
  fn: () => Promise<T>,
): Promise<T> {
  return storage.run(ctx, fn);
}

/** The signed-in caller; throws the sign-in hint for an anonymous request. */
export function requireUser(): McpRequestContext & { user: SessionUser } {
  const ctx = mcpContext();
  if (!ctx.user) throw new McpError(ErrorCode.InvalidParams, NOT_SIGNED_IN);
  return ctx as McpRequestContext & { user: SessionUser };
}
