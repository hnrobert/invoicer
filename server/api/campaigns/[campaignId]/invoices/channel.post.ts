// API layer: parse the request, delegate to server/service.
import { requireCampaignAccess } from "#server/utils/campaign";
import { assignInvoicesToChannel } from "#server/service/campaigns/channels.service";
import type { AssignChannelBody } from "#shared/api";

/** POST /api/campaigns/:id/invoices/channel — assign invoices to a channel. */
export default defineEventHandler(async (event) => {
  const campaignId = Number(getRouterParam(event, "campaignId"));
  const { rights } = await requireCampaignAccess(event, campaignId);
  const body = await readBody<AssignChannelBody>(event);
  return assignInvoicesToChannel(rights, campaignId, body);
});
