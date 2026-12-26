// API layer: parse the request, delegate to server/service.
import { requireCampaignAccess } from "#server/utils/campaign";
import { deleteChannel } from "#server/service/campaigns/channels.service";

/** DELETE /api/campaigns/:id/channels/:channelId — delete a channel. */
export default defineEventHandler(async (event) => {
  const campaignId = Number(getRouterParam(event, "campaignId"));
  const channelId = Number(getRouterParam(event, "channelId"));
  const { user, campaign, rights } = await requireCampaignAccess(
    event,
    campaignId,
  );
  return deleteChannel(user, campaign, rights, channelId);
});
