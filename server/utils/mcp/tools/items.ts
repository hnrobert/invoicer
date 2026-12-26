// Reimbursement items (报销条目): what was bought, who paid for it, and
// which files support it.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { campaignAccessFor } from "#server/utils/campaign";
import {
  assignInvoicesToItem,
  createItem,
  deleteItem,
  listItems,
  updateItem,
} from "#server/service/campaigns/items.service";
import {
  confirmItemProposal,
  getItemProposal,
} from "#server/service/campaigns/automatch.service";
import { tool } from "../errors";
import { requireUser } from "../context";
import type { ItemConfirmGroup } from "#shared/api";

const id = z.number().int().positive();

/** One payer of an item; an amount left out is the automatic even split. */
const payer = z.object({
  user_id: z
    .string()
    .nullable()
    .optional()
    .describe(
      "Organisation member (from list_org_members); omit when typing a name",
    ),
  name: z.string().optional().describe("Real name for the claim form"),
  amount: z
    .number()
    .nonnegative()
    .nullable()
    .optional()
    .describe("This person's part in yuan; omit to split the remainder evenly"),
});

/** An item's fields as update_item takes them: all optional. */
const itemFields = {
  name: z.string().min(1).optional().describe("Item name"),
  channel_id: id
    .nullable()
    .optional()
    .describe("Channel id (see list_channels); null clears it"),
  quantity: z.number().int().nonnegative().nullable().optional(),
  note: z.string().optional(),
  require_invoice: z
    .boolean()
    .optional()
    .describe("Warn when no formal invoice is attached (default true)"),
  require_evidence: z
    .boolean()
    .optional()
    .describe(
      "Warn when no quotation / order screenshot is attached (default true)",
    ),
  payers: z
    .array(payer)
    .optional()
    .describe("Replaces the whole payer list; [] removes them all"),
};

/** The tools take snake_case `channel_id`; the service field is `channelId`. */
function withChannel(
  body: Record<string, unknown>,
  channelId: number | null | undefined,
): Record<string, unknown> {
  return channelId === undefined ? body : { ...body, channelId: channelId };
}

export function registerItemTools(server: McpServer): void {
  tool(
    server,
    "propose_items",
    {
      description:
        "How the campaign's unattached files seem to group into items: clusters with a suggested name, the pass that produced each (orderNo / exact / near / goodsMerge / single…) and a confidence, the files left over with the reason, and how many are still being recognised. Nothing is written — confirm_item_proposal creates the items.",
      inputSchema: { campaign_id: id },
      annotations: { readOnlyHint: true },
    },
    async ({ campaign_id }) => {
      const { user } = requireUser();
      await campaignAccessFor(user, campaign_id);
      return getItemProposal(campaign_id);
    },
  );

  tool(
    server,
    "confirm_item_proposal",
    {
      description:
        "Create items from a grouping and attach the files — the one step that writes. Each group is a new item (`name`) or an existing one (`itemId`), with all its file ids in `invoiceIds`; files left out stay unattached. Managers may use any file; others only files they uploaded and items they created. Show the user the grouping (propose_items) and get a yes before calling this.",
      inputSchema: {
        campaign_id: id,
        groups: z.array(
          z.object({
            name: z.string().optional(),
            itemId: id.nullable().optional(),
            invoiceIds: z.array(id).min(1),
          }),
        ),
      },
      annotations: { destructiveHint: true },
    },
    async ({ campaign_id, groups }) => {
      const { user } = requireUser();
      const { campaign, rights } = await campaignAccessFor(user, campaign_id);
      return confirmItemProposal(user, campaign, rights, {
        groups: groups as ItemConfirmGroup[],
      });
    },
  );

  tool(
    server,
    "list_items",
    {
      description:
        "The campaign's items, each with its actual total, its payers (垫付人) and how many files are attached.",
      inputSchema: { campaign_id: id },
      annotations: { readOnlyHint: true },
    },
    async ({ campaign_id }) => {
      const { user } = requireUser();
      await campaignAccessFor(user, campaign_id);
      return listItems(campaign_id);
    },
  );

  tool(
    server,
    "create_item",
    {
      description:
        "Add an item to the campaign. An item may have several payers; each one's `amount` is their part of the item's total, and a payer without an amount shares what the others left.",
      inputSchema: {
        campaign_id: id,
        ...itemFields,
        // after the spread: here the name is required
        name: z.string().min(1).describe("Item name"),
      },
    },
    async ({ campaign_id, channel_id, ...body }) => {
      const { user } = requireUser();
      const { campaign, rights } = await campaignAccessFor(user, campaign_id);
      return createItem(user, campaign, rights, withChannel(body, channel_id));
    },
  );

  tool(
    server,
    "update_item",
    {
      description:
        "Change an item. Only the fields you pass change; `payers`, when passed, replaces the whole list.",
      inputSchema: { campaign_id: id, item_id: id, ...itemFields },
      annotations: { destructiveHint: true },
    },
    async ({ campaign_id, item_id, channel_id, ...body }) => {
      const { user } = requireUser();
      const { campaign, rights } = await campaignAccessFor(user, campaign_id);
      return updateItem(
        user,
        campaign,
        rights,
        item_id,
        withChannel(body, channel_id),
      );
    },
  );

  tool(
    server,
    "delete_item",
    {
      description:
        "Delete an item. Its files stay in the campaign, detached from any item.",
      inputSchema: { campaign_id: id, item_id: id },
      annotations: { destructiveHint: true },
    },
    async ({ campaign_id, item_id }) => {
      const { user } = requireUser();
      const { campaign, rights } = await campaignAccessFor(user, campaign_id);
      return deleteItem(user, campaign, rights, item_id);
    },
  );

  tool(
    server,
    "assign_invoices_to_item",
    {
      description: "Attach files to an item, or detach them with item_id null.",
      inputSchema: {
        campaign_id: id,
        invoice_ids: z.array(id).min(1),
        item_id: id.nullable(),
      },
    },
    async ({ campaign_id, invoice_ids, item_id }) => {
      const { user } = requireUser();
      const { campaign, rights } = await campaignAccessFor(user, campaign_id);
      return assignInvoicesToItem(user, campaign, rights, {
        invoiceIds: invoice_ids,
        itemId: item_id,
      });
    },
  );
}
