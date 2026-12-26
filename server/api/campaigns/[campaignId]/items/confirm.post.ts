// API layer: parse the request, delegate to server/service.
import { requireCampaignAccess } from "#server/utils/campaign";
import { confirmItemProposal } from "#server/service/campaigns/automatch.service";
import type { ItemConfirmBody } from "#shared/api";

/** POST /api/campaigns/:id/items/confirm — create the items and attach files. */
export default defineEventHandler(async (event) => {
  const campaignId = Number(getRouterParam(event, "campaignId"));
  const { user, campaign, rights } = await requireCampaignAccess(
    event,
    campaignId,
  );
  const body = await readBody<ItemConfirmBody>(event).catch(() => null);
  return confirmItemProposal(user, campaign, rights, body ?? {});
});
