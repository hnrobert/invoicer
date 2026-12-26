// Uploaded files: upload, read what was recognised, correct an amount,
// submit for review, review, delete.
import { basename } from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { campaignAccessFor } from "#server/utils/campaign";
import { uploadInvoices } from "#server/service/campaigns/upload.service";
import {
  deleteInvoice,
  clearUploads,
} from "#server/service/campaigns/clear.service";
import { setInvoiceAmount } from "#server/service/campaigns/amount.service";
import {
  submitAllInvoices,
  submitInvoice,
} from "#server/service/campaigns/submit.service";
import { reviewInvoice } from "#server/service/campaigns/review.service";
import {
  invoiceCampaignId,
  invoiceRawText,
} from "#server/service/invoice/files.service";
import { tool } from "../errors";
import { requireUser } from "../context";
import { fetchUrl } from "../fetchUrl";

const id = z.number().int().positive();

const SUPPORTED = /\.(pdf|jpe?g|png|webp|bmp|gif|tiff?|xml|ofd)$/i;

export function registerFileTools(server: McpServer): void {
  tool(
    server,
    "upload_files",
    {
      description:
        'Upload invoice files (PDF, images, 数电票 XML/OFD) to a campaign. Files come as base64 (`content_base64`, at most 10 per call, small files only — a PDF of 100 KB costs tens of thousands of tokens) or as an https URL the server downloads. For PDFs and batches, upload with a token instead: `curl -H "Authorization: Bearer <token>" -F "files=@a.pdf" <site>/api/campaigns/<id>/upload`. Recognition runs afterwards in the background.',
      inputSchema: {
        campaign_id: id,
        files: z
          .array(
            z.object({
              filename: z
                .string()
                .optional()
                .describe(
                  "Needed with content_base64; taken from the URL otherwise",
                ),
              content_base64: z.string().optional(),
              url: z.string().optional(),
            }),
          )
          .min(1)
          .max(10),
      },
      annotations: { openWorldHint: true },
    },
    async ({ campaign_id, files }) => {
      const { user, limits } = requireUser();
      const { campaign, rights } = await campaignAccessFor(user, campaign_id);
      if (!rights.canUpload) {
        throw createError({
          statusCode: 403,
          statusMessage: "Uploads are closed for this campaign",
        });
      }
      const prepared: { filename: string; data: Buffer }[] = [];
      for (const f of files) {
        let data: Buffer;
        let filename = (f.filename ?? "").trim();
        if (f.url) {
          const got = await fetchUrl(f.url, limits.urlFileBytes);
          data = got.data;
          filename ||= got.filename;
        } else if (f.content_base64) {
          data = Buffer.from(f.content_base64, "base64");
          if (!data.length) {
            throw createError({ statusCode: 400, statusMessage: "Empty file" });
          }
          if (data.length > limits.inlineFileBytes) {
            throw createError({
              statusCode: 400,
              statusMessage: `File larger than ${limits.inlineFileBytes} bytes: upload it with a token and curl`,
            });
          }
        } else {
          throw createError({
            statusCode: 400,
            statusMessage: "Each file needs content_base64 or url",
          });
        }
        filename = basename(filename);
        if (!SUPPORTED.test(filename)) {
          throw createError({
            statusCode: 400,
            statusMessage: `Unsupported file type: ${filename}`,
          });
        }
        prepared.push({ filename, data });
      }
      const results = await uploadInvoices(user, campaign.id, prepared);
      return {
        uploaded: results.map((r) => ({
          id: r.id,
          filename: r.filename,
          status: r.status,
        })),
        note: "Recognition runs in the background. Call get_campaign until has_pending is false.",
      };
    },
  );

  tool(
    server,
    "get_invoice_text",
    {
      description:
        "The text extracted from one uploaded file (invoice fields, OCR).",
      inputSchema: { invoice_id: id },
      annotations: { readOnlyHint: true },
    },
    async ({ invoice_id }) => {
      const { user } = requireUser();
      const campaignId = await invoiceCampaignId(invoice_id);
      const { rights } = await campaignAccessFor(user, campaignId);
      return invoiceRawText(user, rights, invoice_id);
    },
  );

  tool(
    server,
    "set_invoice_amount",
    {
      description:
        "Set or clear the operator-entered amount of a file — for when recognition found none or got it wrong. It overrides the recognised amount in every total.",
      inputSchema: {
        campaign_id: id,
        invoice_id: id,
        amount: z
          .number()
          .nonnegative()
          .nullable()
          .describe("Yuan; null clears the manual amount"),
      },
    },
    async ({ campaign_id, invoice_id, amount }) => {
      const { user } = requireUser();
      const { campaign, rights } = await campaignAccessFor(user, campaign_id);
      return setInvoiceAmount(user, campaign, rights, invoice_id, amount);
    },
  );

  tool(
    server,
    "submit_invoice",
    {
      description:
        "Submit one recognised file for review (organised campaigns review uploads before they count).",
      inputSchema: { campaign_id: id, invoice_id: id },
    },
    async ({ campaign_id, invoice_id }) => {
      const { user } = requireUser();
      const { rights } = await campaignAccessFor(user, campaign_id);
      return submitInvoice(user, rights, campaign_id, invoice_id);
    },
  );

  tool(
    server,
    "submit_all",
    {
      description:
        "Submit every one of your own recognised files in the campaign for review.",
      inputSchema: { campaign_id: id },
    },
    async ({ campaign_id }) => {
      const { user } = requireUser();
      await campaignAccessFor(user, campaign_id);
      return submitAllInvoices(user, campaign_id);
    },
  );

  tool(
    server,
    "review_invoice",
    {
      description:
        "Approve a submitted file as qualified (it then counts toward the campaign total) or reject it as unqualified (it does not). `manual_amount` replaces the amount at the same time.",
      inputSchema: {
        campaign_id: id,
        invoice_id: id,
        decision: z.enum(["qualified", "unqualified"]),
        manual_amount: z.number().nonnegative().optional(),
      },
      annotations: { destructiveHint: true },
    },
    async ({ campaign_id, invoice_id, decision, manual_amount }) => {
      const { user } = requireUser();
      const { campaign, rights } = await campaignAccessFor(user, campaign_id);
      return reviewInvoice(user, campaign, rights, invoice_id, {
        decision,
        ...(manual_amount != null ? { manual_amount } : {}),
      });
    },
  );

  tool(
    server,
    "delete_file",
    {
      description:
        "Delete one uploaded file and its record. This cannot be undone.",
      inputSchema: { campaign_id: id, invoice_id: id },
      annotations: { destructiveHint: true },
    },
    async ({ campaign_id, invoice_id }) => {
      const { user } = requireUser();
      const { campaign, rights } = await campaignAccessFor(user, campaign_id);
      return deleteInvoice(user, campaign, rights, invoice_id);
    },
  );

  tool(
    server,
    "clear_files",
    {
      description:
        "Delete many files of the campaign at once — everyone's when you manage or review it, otherwise only your own. This cannot be undone.",
      inputSchema: { campaign_id: id },
      annotations: { destructiveHint: true },
    },
    async ({ campaign_id }) => {
      const { user } = requireUser();
      const { campaign, rights } = await campaignAccessFor(user, campaign_id);
      return clearUploads(user, campaign.id, rights);
    },
  );
}
