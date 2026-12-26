// API layer: parse the request, delegate to server/service.
import { requireCampaignAccess } from "#server/utils/campaign";
import { removeChannelReviewer } from "#server/service/campaigns/channels.service";

/** DELETE .../reviewers/:userId — remove a reviewer from a channel. */
export default defineEventHandler(async (event) => {
  const campaignId = Number(getRouterParam(event, "campaignId"));
  const channelId = Number(getRouterParam(event, "channelId"));
  const userId = getRouterParam(event, "userId")!;
  const { user, campaign, rights } = await requireCampaignAccess(
    event,
    campaignId,
  );
  return removeChannelReviewer(user, campaign, rights, channelId, userId);
});
