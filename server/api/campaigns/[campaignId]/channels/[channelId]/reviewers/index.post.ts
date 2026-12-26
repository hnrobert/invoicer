// API layer: parse the request, delegate to server/service.
import { requireCampaignAccess } from "#server/utils/campaign";
import { addChannelReviewer } from "#server/service/campaigns/channels.service";
import type { EmailBody } from "#shared/api";

/** POST /api/campaigns/:id/channels/:channelId/reviewers — assign a reviewer. */
export default defineEventHandler(async (event) => {
  const campaignId = Number(getRouterParam(event, "campaignId"));
  const channelId = Number(getRouterParam(event, "channelId"));
  const { user, campaign, rights } = await requireCampaignAccess(
    event,
    campaignId,
  );
  const { email } = await readBody<EmailBody>(event);
  return addChannelReviewer(user, campaign, rights, channelId, email);
});
