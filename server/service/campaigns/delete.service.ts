import { In } from "typeorm";
import { AppDataSource } from "#server/utils/database";
import { Campaign } from "#server/entities/campaign.entity";
import { Invoice } from "#server/entities/invoice.entity";
import { CampaignItem } from "#server/entities/campaignItem.entity";
import { CampaignItemPayer } from "#server/entities/campaignItemPayer.entity";
import { CampaignChannel } from "#server/entities/campaignChannel.entity";
import { ChannelReviewer } from "#server/entities/channelReviewer.entity";
import { CampaignCollaborator } from "#server/entities/campaignCollaborator.entity";
import { CampaignTitle } from "#server/entities/campaignTitle.entity";
import { CampaignTransfer } from "#server/entities/campaignTransfer.entity";
import { storage } from "#server/utils/storage";
import { logAudit } from "#server/utils/audit";
import type { CampaignDeleteResponse } from "#shared/api";
import type { AuthUser, CampaignRights } from "#shared/types";

/**
 * Delete a campaign for good, together with everything that belongs to it:
 * uploaded files (in storage and as records), items and their payers, channels
 * and their reviewers, collaborators, the selected titles and its transfer
 * history. The audit log keeps its entries — a campaign id is all they hold.
 * Managers only, and the caller must type the campaign's name.
 */
export async function deleteCampaign(
  user: Pick<AuthUser, "id">,
  campaign: Campaign,
  rights: CampaignRights,
  confirmName: string | undefined,
): Promise<CampaignDeleteResponse> {
  if (!rights.canManage) {
    throw createError({ statusCode: 403, statusMessage: "Managers only" });
  }
  if (
    (confirmName ?? "").trim().toLowerCase() !==
    campaign.name.trim().toLowerCase()
  ) {
    throw createError({
      statusCode: 400,
      statusMessage: "Type the campaign name to confirm",
    });
  }
  const campaignId = campaign.id;
  const ds = AppDataSource;
  const itemIds = (
    await ds.getRepository(CampaignItem).find({ where: { campaignId } })
  ).map((i) => i.id);
  const channelIds = (
    await ds.getRepository(CampaignChannel).find({ where: { campaignId } })
  ).map((g) => g.id);
  const files = await ds.getRepository(Invoice).find({ where: { campaignId } });

  await ds.transaction(async (em) => {
    if (itemIds.length)
      await em.getRepository(CampaignItemPayer).delete({ itemId: In(itemIds) });
    await em.getRepository(CampaignItem).delete({ campaignId });
    if (channelIds.length)
      await em
        .getRepository(ChannelReviewer)
        .delete({ channelId: In(channelIds) });
    await em.getRepository(CampaignChannel).delete({ campaignId });
    await em.getRepository(CampaignCollaborator).delete({ campaignId });
    await em.getRepository(CampaignTitle).delete({ campaignId });
    await em.getRepository(CampaignTransfer).delete({ campaignId });
    await em.getRepository(Invoice).delete({ campaignId });
    await em.getRepository(Campaign).delete({ id: campaignId });
  });
  // the records are gone; an orphaned file left by a failed removal harms
  // nothing, so each is tried on its own
  for (const f of files) {
    try {
      await storage.remove(f.savedPath);
    } catch (e) {
      console.error(`[campaign] file not removed: ${f.savedPath}`, e);
    }
  }
  logAudit({
    organizationId: campaign.organizationId,
    campaignId,
    actorId: user.id,
    action: "campaign.delete",
    target: campaign.name,
    meta: { files: files.length, items: itemIds.length },
  });
  return { ok: true, msg: "Campaign deleted", files: files.length };
}
