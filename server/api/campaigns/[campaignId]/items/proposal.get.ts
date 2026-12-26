// API layer: parse the request, delegate to server/service.
import { requireCampaignAccess } from "#server/utils/campaign";
import { getItemProposal } from "#server/service/campaigns/automatch.service";

/** GET /api/campaigns/:id/items/proposal — how the unattached files group. */
export default defineEventHandler(async (event) => {
  const campaignId = Number(getRouterParam(event, "campaignId"));
  await requireCampaignAccess(event, campaignId);
  return getItemProposal(campaignId);
});
