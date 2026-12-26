// Exports of a campaign.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { campaignAccessFor } from "#server/utils/campaign";
import {
  exportCampaign,
  type ExportFormat,
} from "#server/service/campaigns/exportFiles.service";
import { tool } from "../errors";
import { requireUser } from "../context";

const FORMATS = ["csv", "xlsx", "zip", "claim", "form", "package"] as const;

/** Embedded (base64) exports above this are refused: use the download link. */
const INLINE_MAX_BYTES = 8 * 1024 * 1024;

/** Whatever the exporter produced (bytes, text, a Blob) as a Buffer. */
async function toBuffer(body: BlobPart): Promise<Buffer> {
  if (body instanceof Blob) return Buffer.from(await body.arrayBuffer());
  if (body instanceof ArrayBuffer) return Buffer.from(body);
  if (ArrayBuffer.isView(body))
    return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  return Buffer.from(String(body), "utf8");
}

export function registerExportTools(server: McpServer): void {
  tool(
    server,
    "export_campaign",
    {
      description:
        "Export a campaign. csv (file list), xlsx (spreadsheet), zip (files + list), claim (报销表 docx), form (报销项目表 docx), package (报销包). CSV comes back as text; the binary formats come back base64-encoded only with inline=true (and under 8 MiB), otherwise as a download command for an access token.",
      inputSchema: {
        campaign_id: z.number().int().positive(),
        format: z.enum(FORMATS),
        channel_id: z
          .number()
          .int()
          .positive()
          .nullable()
          .optional()
          .describe("Limit to one channel (see list_channels)"),
        status: z.string().optional(),
        q: z.string().optional().describe("Filter by file name or merchant"),
        inline: z.boolean().optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ campaign_id, format, channel_id, status, q, inline }) => {
      const { user, baseUrl } = requireUser();
      const { campaign, rights } = await campaignAccessFor(user, campaign_id);
      const out = await exportCampaign(
        user,
        campaign,
        rights,
        format as ExportFormat,
        channel_id ?? null,
        { status, q },
      );
      if (format === "csv") {
        return {
          filename: out.filename,
          csv: (await toBuffer(out.body)).toString("utf8"),
        };
      }
      const body = await toBuffer(out.body);
      if (inline && body.length <= INLINE_MAX_BYTES) {
        return {
          filename: out.filename,
          contentType: out.contentType,
          base64: body.toString("base64"),
        };
      }
      const query = new URLSearchParams({ format });
      if (channel_id != null) query.set("channelId", String(channel_id));
      if (status) query.set("status", status);
      if (q) query.set("q", q);
      return {
        filename: out.filename,
        bytes: body.length,
        note: "Binary file: save it with a personal access token (Settings → 访问令牌).",
        curl: `curl -H "Authorization: Bearer <token>" -o "${out.filename}" "${baseUrl}/api/campaigns/${campaign.id}/export?${query}"`,
      };
    },
  );
}
