/**
 * The MCP connections kept in memory: one server + transport per
 * connection, looked up by the session id the client sends back. A `login`
 * made on a connection lives in its record, so the next request on that
 * connection is signed in. Everything here is lost on a restart — a client
 * then initialises again and signs in again, or uses an access token.
 */
import { randomUUID } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { INSTRUCTIONS, registerTools } from "./tools";

export interface McpSession {
  id: string;
  server: McpServer;
  transport: WebStandardStreamableHTTPServerTransport;
  /** The `login` sign-in as a `name=value` cookie pair; null when not signed in that way. */
  cookie: string | null;
  createdAt: number;
  lastSeen: number;
}

const MAX_SESSIONS = 2000;

const sessions = new Map<string, McpSession>();

/** A new, not yet registered connection; it enters the map once it has an id. */
export async function createSession(): Promise<McpSession> {
  const server = new McpServer(
    { name: "invoicer", version: "1.0.0" },
    { instructions: INSTRUCTIONS },
  );
  registerTools(server);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: () => randomUUID(),
    // one JSON response per request, no SSE stream kept open
    enableJsonResponse: true,
  });
  await server.connect(transport);
  const now = Date.now();
  return {
    id: "",
    server,
    transport,
    cookie: null,
    createdAt: now,
    lastSeen: now,
  };
}

/** Record the id the transport issued on `initialize`, evicting the oldest when full. */
export function registerSession(rec: McpSession): McpSession {
  rec.id = rec.transport.sessionId ?? "";
  if (!rec.id) return rec;
  sessions.set(rec.id, rec);
  if (sessions.size > MAX_SESSIONS) {
    const oldest = [...sessions.values()].sort(
      (a, b) => a.lastSeen - b.lastSeen,
    )[0];
    if (oldest && oldest !== rec) {
      sessions.delete(oldest.id);
      void oldest.transport.close();
    }
  }
  return rec;
}

export function findSession(id: string): McpSession | undefined {
  return sessions.get(id);
}

export async function closeSession(rec: McpSession): Promise<void> {
  sessions.delete(rec.id);
  await rec.transport.close();
}

/** Drop connections idle for longer than `ttlMs`. Call now and then. */
export async function sweepSessions(ttlMs: number): Promise<void> {
  const before = Date.now() - ttlMs;
  for (const rec of [...sessions.values()]) {
    if (rec.lastSeen < before) await closeSession(rec);
  }
}
