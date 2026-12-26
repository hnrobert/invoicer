// API layer: parse the request, delegate to server/service.
import { requireCampaignAccess } from "#server/utils/campaign";
import { listChannels } from "#server/service/campaigns/channels.service";

/** GET /api/campaigns/:id/channels — channels with reviewer assignments. */
export default defineEventHandler(async (event) => {
  const campaignId = Number(getRouterParam(event, "campaignId"));
  await requireCampaignAccess(event, campaignId);
  return listChannels(campaignId);
});
