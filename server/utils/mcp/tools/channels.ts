// Channels (渠道, e.g. 团委 / CS): how a campaign's files are split for
// review and export.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { campaignAccessFor } from "#server/utils/campaign";
import {
  addChannelReviewer,
  assignInvoicesToChannel,
  createChannel,
  deleteChannel,
  listChannels,
  removeChannelReviewer,
} from "#server/service/campaigns/channels.service";
import { tool } from "../errors";
import { requireUser } from "../context";

const id = z.number().int().positive();

export function registerChannelTools(server: McpServer): void {
  tool(
    server,
    "list_channels",
    {
      description:
        "The campaign's channels (渠道, such as 团委 / CS) with the reviewers assigned to each.",
      inputSchema: { campaign_id: id },
      annotations: { readOnlyHint: true },
    },
    async ({ campaign_id }) => {
      const { user } = requireUser();
      await campaignAccessFor(user, campaign_id);
      return listChannels(campaign_id);
    },
  );

  tool(
    server,
    "create_channel",
    {
      description: "Add a channel to the campaign.",
      inputSchema: { campaign_id: id, name: z.string().min(1) },
    },
    async ({ campaign_id, name }) => {
      const { user } = requireUser();
      const { campaign, rights } = await campaignAccessFor(user, campaign_id);
      return createChannel(user, campaign, rights, name);
    },
  );

  tool(
    server,
    "delete_channel",
    {
      description:
        "Delete a channel. Its files stay in the campaign, with no channel.",
      inputSchema: { campaign_id: id, channel_id: id },
      annotations: { destructiveHint: true },
    },
    async ({ campaign_id, channel_id }) => {
      const { user } = requireUser();
      const { campaign, rights } = await campaignAccessFor(user, campaign_id);
      return deleteChannel(user, campaign, rights, channel_id);
    },
  );

  tool(
    server,
    "add_channel_reviewer",
    {
      description: "Assign a reviewer to a channel by their e-mail.",
      inputSchema: {
        campaign_id: id,
        channel_id: id,
        email: z.string().email(),
      },
    },
    async ({ campaign_id, channel_id, email }) => {
      const { user } = requireUser();
      const { campaign, rights } = await campaignAccessFor(user, campaign_id);
      return addChannelReviewer(user, campaign, rights, channel_id, email);
    },
  );

  tool(
    server,
    "remove_channel_reviewer",
    {
      description: "Unassign a reviewer from a channel.",
      inputSchema: { campaign_id: id, channel_id: id, user_id: z.string() },
      annotations: { destructiveHint: true },
    },
    async ({ campaign_id, channel_id, user_id }) => {
      const { user } = requireUser();
      const { campaign, rights } = await campaignAccessFor(user, campaign_id);
      return removeChannelReviewer(user, campaign, rights, channel_id, user_id);
    },
  );

  tool(
    server,
    "assign_invoices_to_channel",
    {
      description:
        "Put files in a channel, or take them out with channel_id null.",
      inputSchema: {
        campaign_id: id,
        invoice_ids: z.array(id).min(1),
        channel_id: id.nullable(),
      },
    },
    async ({ campaign_id, invoice_ids, channel_id }) => {
      const { user } = requireUser();
      const { rights } = await campaignAccessFor(user, campaign_id);
      return assignInvoicesToChannel(rights, campaign_id, {
        invoiceIds: invoice_ids,
        channelId: channel_id,
      });
    },
  );
}
