// API layer: parse the request, delegate to server/service.
import { requireCampaignAccess } from "#server/utils/campaign";
import { deleteCampaign } from "#server/service/campaigns/delete.service";

/**
 * DELETE /api/campaigns/:id — delete the campaign and everything in it.
 * The body must carry the campaign's name as `confirm`.
 */
export default defineEventHandler(async (event) => {
  const campaignId = Number(getRouterParam(event, "campaignId"));
  const { user, campaign, rights } = await requireCampaignAccess(
    event,
    campaignId,
  );
  const body = await readBody<{ confirm?: string }>(event).catch(() => null);
  return deleteCampaign(user, campaign, rights, body?.confirm);
});
