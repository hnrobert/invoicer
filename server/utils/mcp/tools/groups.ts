// Groups (分组 / 渠道): how a campaign's files are split for review and export.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { campaignAccessFor } from "#server/utils/campaign";
import {
  addGroupReviewer,
  assignInvoicesToGroup,
  createGroup,
  deleteGroup,
  listGroups,
  removeGroupReviewer,
} from "#server/service/campaigns/groups.service";
import { tool } from "../errors";
import { requireUser } from "../context";

const id = z.number().int().positive();

export function registerGroupTools(server: McpServer): void {
  tool(
    server,
    "list_groups",
    {
      description:
        "The campaign's groups (channels such as 团委 / CS) with the reviewers assigned to each.",
      inputSchema: { campaign_id: id },
      annotations: { readOnlyHint: true },
    },
    async ({ campaign_id }) => {
      const { user } = requireUser();
      await campaignAccessFor(user, campaign_id);
      return listGroups(campaign_id);
    },
  );

  tool(
    server,
    "create_group",
    {
      description: "Add a group to the campaign.",
      inputSchema: { campaign_id: id, name: z.string().min(1) },
    },
    async ({ campaign_id, name }) => {
      const { user } = requireUser();
      const { campaign, rights } = await campaignAccessFor(user, campaign_id);
      return createGroup(user, campaign, rights, name);
    },
  );

  tool(
    server,
    "delete_group",
    {
      description: "Delete a group. Its files stay in the campaign, ungrouped.",
      inputSchema: { campaign_id: id, group_id: id },
      annotations: { destructiveHint: true },
    },
    async ({ campaign_id, group_id }) => {
      const { user } = requireUser();
      const { campaign, rights } = await campaignAccessFor(user, campaign_id);
      return deleteGroup(user, campaign, rights, group_id);
    },
  );

  tool(
    server,
    "add_group_reviewer",
    {
      description: "Assign a reviewer to a group by their e-mail.",
      inputSchema: { campaign_id: id, group_id: id, email: z.string().email() },
    },
    async ({ campaign_id, group_id, email }) => {
      const { user } = requireUser();
      const { campaign, rights } = await campaignAccessFor(user, campaign_id);
      return addGroupReviewer(user, campaign, rights, group_id, email);
    },
  );

  tool(
    server,
    "remove_group_reviewer",
    {
      description: "Unassign a reviewer from a group.",
      inputSchema: { campaign_id: id, group_id: id, user_id: z.string() },
      annotations: { destructiveHint: true },
    },
    async ({ campaign_id, group_id, user_id }) => {
      const { user } = requireUser();
      const { campaign, rights } = await campaignAccessFor(user, campaign_id);
      return removeGroupReviewer(user, campaign, rights, group_id, user_id);
    },
  );

  tool(
    server,
    "assign_invoices_to_group",
    {
      description: "Put files in a group, or take them out with group_id null.",
      inputSchema: {
        campaign_id: id,
        invoice_ids: z.array(id).min(1),
        group_id: id.nullable(),
      },
    },
    async ({ campaign_id, invoice_ids, group_id }) => {
      const { user } = requireUser();
      const { rights } = await campaignAccessFor(user, campaign_id);
      return assignInvoicesToGroup(rights, campaign_id, {
        invoiceIds: invoice_ids,
        groupId: group_id,
      });
    },
  );
}
