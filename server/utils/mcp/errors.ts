/**
 * Tool plumbing shared by every tool file: one wrapper that turns what a
 * service returns into an MCP tool result and turns what it throws into an
 * MCP error the caller can act on.
 */
import { McpError, ErrorCode } from "@modelcontextprotocol/sdk/types.js";
import type {
  McpServer,
  ToolCallback,
} from "@modelcontextprotocol/sdk/server/mcp.js";
import type {
  ShapeOutput,
  ZodRawShapeCompat,
} from "@modelcontextprotocol/sdk/server/zod-compat.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

/** A service's `createError` (400 / 403 / 404) reaches the caller as-is. */
export function toMcpError(e: unknown): McpError {
  if (e instanceof McpError) return e;
  const err = e as { statusCode?: number; statusMessage?: string } | null;
  const code = err?.statusCode;
  if (code === 400 || code === 403 || code === 404) {
    return new McpError(
      ErrorCode.InvalidParams,
      `${code}: ${err?.statusMessage ?? "Request rejected"}`,
    );
  }
  console.error("[mcp] tool failed", e);
  return new McpError(
    ErrorCode.InternalError,
    "The server failed to run this tool; its log has the details.",
  );
}

/**
 * Register a tool whose handler returns plain data. The data comes back as
 * JSON text and, when it is an object, as structured content too.
 */
export function tool<Schema extends ZodRawShapeCompat>(
  server: McpServer,
  name: string,
  config: {
    description: string;
    inputSchema: Schema;
    annotations?: {
      readOnlyHint?: boolean;
      destructiveHint?: boolean;
      idempotentHint?: boolean;
      openWorldHint?: boolean;
    };
  },
  handler: (args: ShapeOutput<Schema>) => Promise<unknown>,
): void {
  server.registerTool(
    name,
    {
      description: config.description,
      inputSchema: config.inputSchema,
      annotations: {
        ...config.annotations,
        openWorldHint: config.annotations?.openWorldHint ?? false,
      },
    },
    // typed loosely and asserted back: the SDK infers the callback's argument
    // type from the generic, which it cannot see through this wrapper
    (async (args: ShapeOutput<Schema>): Promise<CallToolResult> => {
      let data: unknown;
      try {
        data = await handler(args);
      } catch (e) {
        throw toMcpError(e);
      }
      const isObject =
        typeof data === "object" && data !== null && !Array.isArray(data);
      const structured = (isObject ? data : { result: data }) as Record<
        string,
        unknown
      >;
      return {
        content: [{ type: "text", text: JSON.stringify(structured) }],
        structuredContent: structured,
      };
    }) as unknown as ToolCallback<Schema>,
  );
}
