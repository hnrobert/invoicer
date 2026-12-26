// Stored invoice titles (开票抬头) and the parser that turns pasted 开票信息
// into one.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { parseInvoiceTitle } from "../../../../lib/invoiceTitle";
import {
  createTitle,
  deleteTitle,
  listTitles,
  updateTitle,
} from "#server/service/titles/titles.service";
import { tool } from "../errors";
import { requireUser } from "../context";

const id = z.number().int().positive();

const titleFields = {
  title: z.string().optional().describe("Buyer title (发票抬头)"),
  taxId: z.string().optional(),
  bankName: z.string().optional(),
  bankAccount: z.string().optional(),
  address: z.string().optional(),
  phone: z.string().optional(),
};

export function registerTitleTools(server: McpServer): void {
  tool(
    server,
    "list_titles",
    {
      description:
        "Stored invoice titles: personal, site-wide and your organisations'. With `scope`: personal, site or org (org needs org_id).",
      inputSchema: {
        scope: z.enum(["personal", "site", "org"]).optional(),
        org_id: z.string().optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ scope, org_id }) => {
      const { user } = requireUser();
      return listTitles(user, scope ?? "", org_id ?? "");
    },
  );

  tool(
    server,
    "parse_invoice_title",
    {
      description:
        "Turn pasted 开票信息 text (any of the usual layouts) into title / tax id / bank / account / address / phone, without saving anything.",
      inputSchema: { text: z.string().min(1) },
      annotations: { readOnlyHint: true },
    },
    async ({ text }) => parseInvoiceTitle(text),
  );

  tool(
    server,
    "create_title",
    {
      description:
        "Store an invoice title. owner_type user (default), org (needs org_id) or site.",
      inputSchema: {
        owner_type: z.enum(["user", "org", "site"]).optional(),
        org_id: z.string().optional(),
        ...titleFields,
      },
    },
    async (body) => createTitle(requireUser().user, body),
  );

  tool(
    server,
    "create_title_from_text",
    {
      description:
        "Parse pasted 开票信息 text and store the result as an invoice title in one step.",
      inputSchema: {
        text: z.string().min(1),
        owner_type: z.enum(["user", "org", "site"]).optional(),
        org_id: z.string().optional(),
      },
    },
    async ({ text, ...owner }) => {
      const { user } = requireUser();
      const parsed = parseInvoiceTitle(text);
      if (!parsed.title && !parsed.taxId) {
        throw createError({
          statusCode: 400,
          statusMessage: "No title or tax id found in the text",
        });
      }
      return createTitle(user, { ...owner, ...parsed });
    },
  );

  tool(
    server,
    "update_title",
    {
      description: "Change a stored title. Only the fields you pass change.",
      inputSchema: { title_id: id, ...titleFields },
    },
    async ({ title_id, ...fields }) => {
      const { user } = requireUser();
      // the service takes every field as a string
      const clean: Record<string, string> = {};
      for (const [k, v] of Object.entries(fields))
        if (typeof v === "string") clean[k] = v;
      return updateTitle(user, title_id, clean);
    },
  );

  tool(
    server,
    "delete_title",
    {
      description:
        "Delete a stored title. Campaigns that selected it keep their buyer title.",
      inputSchema: { title_id: id },
      annotations: { destructiveHint: true },
    },
    async ({ title_id }) => deleteTitle(requireUser().user, title_id),
  );
}
