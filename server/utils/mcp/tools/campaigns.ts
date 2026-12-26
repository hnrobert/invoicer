// Campaigns (活动), the organisations they live in, their settings and the
// people who share them.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { sqlAll } from "#server/utils/auth";
import { campaignAccessFor, isOrgMember } from "#server/utils/campaign";
import { createCampaign } from "#server/service/campaigns/create.service";
import { listCampaignsFor } from "#server/service/campaigns/list.service";
import { campaignDetail } from "#server/service/campaigns/detail.service";
import { deleteCampaign } from "#server/service/campaigns/delete.service";
import { updateCampaignSettings } from "#server/service/campaigns/settings.service";
import { listOrgMembers } from "#server/service/orgs/org.service";
import {
  addCollaborator,
  listCollaborators,
  removeCollaborator,
} from "#server/service/campaigns/collaborators.service";
import { tool } from "../errors";
import { requireUser } from "../context";

const id = z.number().int().positive();

export function registerCampaignTools(server: McpServer): void {
  tool(
    server,
    "list_organizations",
    {
      description: "The organisations (组织) you belong to.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => {
      const { user } = requireUser();
      const rows = await sqlAll<{
        id: string;
        name: string;
        slug: string;
        role: string;
      }>(
        'SELECT o."id" AS id, o."name" AS name, o."slug" AS slug, m."role" AS role FROM organization o JOIN member m ON m."organizationId" = o."id" WHERE m."userId" = $1 ORDER BY o."name"',
        [user.id],
      );
      return { organizations: rows };
    },
  );

  tool(
    server,
    "list_org_members",
    {
      description:
        "The members of one organisation, with the name a claim form should carry.",
      inputSchema: { org_id: z.string().describe("Organisation id") },
      annotations: { readOnlyHint: true },
    },
    async ({ org_id }) => {
      const { user } = requireUser();
      if (!(await isOrgMember(org_id, user.id))) {
        throw createError({ statusCode: 403, statusMessage: "Not a member" });
      }
      return listOrgMembers(org_id);
    },
  );

  tool(
    server,
    "list_campaigns",
    {
      description:
        "Your reimbursement campaigns (活动): personal ones, your organisations', and ones shared with you. Each carries its id, name, status and the organisation it belongs to.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => {
      const { user } = requireUser();
      return listCampaignsFor(user);
    },
  );

  tool(
    server,
    "get_campaign",
    {
      description:
        "One campaign in full: settings, the stored invoice titles, its items (报销条目) and every uploaded file with what was recognised — status, amount, buyer title, tax id, reason. `has_pending` is true while files are still being recognised: call again until it is false.",
      inputSchema: { campaign_id: id },
      annotations: { readOnlyHint: true },
    },
    async ({ campaign_id }) => {
      const { user } = requireUser();
      const { campaign, rights } = await campaignAccessFor(user, campaign_id);
      const d = await campaignDetail(user, campaign, rights);
      // the raw extraction text is long; get_invoice_text returns it on request
      return {
        ...d,
        invoices: d.invoices.map((i) => {
          const { rawText, ...rest } = i as typeof i & { rawText?: string };
          void rawText;
          return rest;
        }),
      };
    },
  );

  tool(
    server,
    "create_campaign",
    {
      description:
        "Create an empty campaign. Give an organisation id to put it under that organisation (you must be a member); without one it is personal. The buyer title / tax id is what uploaded invoices must match.",
      inputSchema: {
        name: z.string().min(1).describe("Campaign name"),
        organization_id: z
          .string()
          .optional()
          .describe("From list_organizations; omit for a personal campaign"),
        title: z.string().optional().describe("Buyer title (发票抬头)"),
        tax_id: z.string().optional().describe("Buyer tax id"),
        title_ids: z
          .array(id)
          .optional()
          .describe("Stored titles (see list_titles)"),
      },
    },
    async (body) => createCampaign(requireUser().user, body),
  );

  tool(
    server,
    "update_campaign_settings",
    {
      description:
        "Change a campaign's settings. Only the fields you pass change. `status` closed/archived stops uploads; `visibility` public lets any signed-in user find and upload to it.",
      inputSchema: {
        campaign_id: id,
        name: z.string().optional(),
        visibility: z.enum(["public", "internal", "private"]).optional(),
        searchable: z.boolean().optional(),
        status: z.enum(["active", "closed", "archived"]).optional(),
        deadline: z.string().nullable().optional(),
        participants: z
          .string()
          .optional()
          .describe("Participant roster as JSON: [{en, zh, id}]"),
      },
      annotations: { destructiveHint: true },
    },
    async ({ campaign_id, ...body }) => {
      const { user } = requireUser();
      const { campaign, rights } = await campaignAccessFor(user, campaign_id);
      return updateCampaignSettings(user, campaign, rights, body);
    },
  );

  tool(
    server,
    "delete_campaign",
    {
      description:
        "Delete a campaign for good, with every file, item and setting in it. Managers only. `confirm_name` must be the campaign's exact name (it comes back in get_campaign). Confirm with the user before calling this.",
      inputSchema: {
        campaign_id: id,
        confirm_name: z
          .string()
          .min(1)
          .describe("The campaign name, as confirmation"),
      },
      annotations: { destructiveHint: true },
    },
    async ({ campaign_id, confirm_name }) => {
      const { user } = requireUser();
      const { campaign, rights } = await campaignAccessFor(user, campaign_id);
      return deleteCampaign(user, campaign, rights, confirm_name);
    },
  );

  tool(
    server,
    "list_collaborators",
    {
      description:
        "People outside the organisation who may upload to the campaign.",
      inputSchema: { campaign_id: id },
      annotations: { readOnlyHint: true },
    },
    async ({ campaign_id }) => {
      const { user } = requireUser();
      const { campaign, rights } = await campaignAccessFor(user, campaign_id);
      return listCollaborators(campaign.id, rights);
    },
  );

  tool(
    server,
    "add_collaborator",
    {
      description: "Let another user upload to the campaign by their e-mail.",
      inputSchema: { campaign_id: id, email: z.string().email() },
    },
    async ({ campaign_id, email }) => {
      const { user } = requireUser();
      const { campaign, rights } = await campaignAccessFor(user, campaign_id);
      return addCollaborator(user, campaign, rights, email);
    },
  );

  tool(
    server,
    "remove_collaborator",
    {
      description: "Take a collaborator's access to the campaign away.",
      inputSchema: { campaign_id: id, user_id: z.string() },
      annotations: { destructiveHint: true },
    },
    async ({ campaign_id, user_id }) => {
      const { user } = requireUser();
      const { campaign, rights } = await campaignAccessFor(user, campaign_id);
      return removeCollaborator(user, campaign, rights, user_id);
    },
  );
}
