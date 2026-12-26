// API layer: parse the request, delegate to server/service.
import { requireCampaignAccess } from "#server/utils/campaign";
import { createChannel } from "#server/service/campaigns/channels.service";
import type { ChannelCreateBody } from "#shared/api";

/** POST /api/campaigns/:id/channels — create a channel. */
export default defineEventHandler(async (event) => {
  const campaignId = Number(getRouterParam(event, "campaignId"));
  const { user, campaign, rights } = await requireCampaignAccess(
    event,
    campaignId,
  );
  const { name } = await readBody<ChannelCreateBody>(event);
  return createChannel(user, campaign, rights, name);
});
