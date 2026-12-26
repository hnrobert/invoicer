import { In } from "typeorm";
import { AppDataSource } from "#server/utils/database";
import { CampaignChannel } from "#server/entities/campaignChannel.entity";
import { ChannelReviewer } from "#server/entities/channelReviewer.entity";
import { Invoice } from "#server/entities/invoice.entity";
import type { Campaign } from "#server/entities/campaign.entity";
import { sqlAll, sqlGet } from "#server/utils/auth";
import { logAudit } from "#server/utils/audit";
import { notify } from "#server/utils/notify";
import type {
  AssignChannelBody,
  EmailBody,
  ChannelCreateBody,
  ChannelCreateResponse,
  ChannelsResponse,
  OkResponse,
} from "#shared/api";
import type { AuthUser, CampaignRights } from "#shared/types";

function requireManage(rights: CampaignRights): void {
  if (!rights.canManage) {
    throw createError({ statusCode: 403, statusMessage: "Managers only" });
  }
}

/** List the campaign's channels with their reviewer assignments. */
export async function listChannels(
  campaignId: number,
): Promise<ChannelsResponse> {
  const channels = await AppDataSource.getRepository(CampaignChannel).find({
    where: { campaignId },
    order: { id: "asc" },
  });
  const ids = channels.map((g) => g.id);
  const assigns = ids.length
    ? await AppDataSource.getRepository(ChannelReviewer).find({
        where: { channelId: In(ids) },
      })
    : [];
  const uids = [...new Set(assigns.map((a) => a.userId))];
  const users = uids.length
    ? await sqlAll<{ id: string; name: string; email: string }>(
        `SELECT id, name, email FROM "user" WHERE id IN (${uids.map((_, i) => `$${i + 1}`).join(",")})`,
        uids,
      )
    : [];
  const byId = new Map(users.map((u) => [u.id, u]));

  return {
    ok: true,
    channels: channels.map((g) => ({
      id: g.id,
      name: g.name,
      reviewers: assigns
        .filter((a) => a.channelId === g.id)
        .map((a) => ({
          userId: a.userId,
          name: byId.get(a.userId)?.name ?? a.userId,
          email: byId.get(a.userId)?.email ?? "",
        })),
    })),
  };
}

/** Create a channel (manager only). */
export async function createChannel(
  user: Pick<AuthUser, "id">,
  campaign: Campaign,
  rights: CampaignRights,
  name: ChannelCreateBody["name"],
): Promise<ChannelCreateResponse> {
  const campaignId = campaign.id;
  requireManage(rights);
  const n = (name ?? "").trim().slice(0, 40);
  if (!n) {
    throw createError({ statusCode: 400, statusMessage: "Name is required" });
  }
  const dup = await AppDataSource.getRepository(CampaignChannel).findOneBy({
    campaignId,
    name: n,
  });
  if (dup) {
    throw createError({ statusCode: 400, statusMessage: "Name exists" });
  }
  const g = await AppDataSource.getRepository(CampaignChannel).save({
    campaignId,
    name: n,
  });
  logAudit({
    organizationId: campaign.organizationId,
    campaignId,
    actorId: user.id,
    action: "campaign.channel.create",
    target: n,
  });
  return { ok: true, channel: { id: g.id, name: g.name } };
}

/** Delete a channel: its invoices become noChannel, assignments removed. */
export async function deleteChannel(
  user: Pick<AuthUser, "id">,
  campaign: Campaign,
  rights: CampaignRights,
  channelId: number,
): Promise<OkResponse> {
  const campaignId = campaign.id;
  requireManage(rights);
  const repo = AppDataSource.getRepository(CampaignChannel);
  const g = await repo.findOneBy({ id: channelId, campaignId });
  if (!g) throw createError({ statusCode: 404, statusMessage: "Not found" });
  await AppDataSource.getRepository(Invoice).update(
    { channelId },
    { channelId: null },
  );
  await AppDataSource.getRepository(ChannelReviewer).delete({ channelId });
  await repo.delete({ id: channelId });
  logAudit({
    organizationId: campaign.organizationId,
    campaignId,
    actorId: user.id,
    action: "campaign.channel.delete",
    target: g.name,
  });
  return { ok: true };
}

/** Assign a reviewer to a channel by email (manager only). */
export async function addChannelReviewer(
  user: Pick<AuthUser, "id">,
  campaign: Campaign,
  rights: CampaignRights,
  channelId: number,
  email: EmailBody["email"],
): Promise<OkResponse> {
  const campaignId = campaign.id;
  requireManage(rights);
  const channel = await AppDataSource.getRepository(CampaignChannel).findOneBy({
    id: channelId,
    campaignId,
  });
  if (!channel) {
    throw createError({ statusCode: 404, statusMessage: "Channel not found" });
  }
  const u = await sqlGet<{ id: string; name: string; email: string }>(
    'SELECT id, name, email FROM "user" WHERE lower(email) = $1',
    [(email ?? "").trim().toLowerCase()],
  );
  if (!u) {
    throw createError({ statusCode: 404, statusMessage: "User not found" });
  }
  const repo = AppDataSource.getRepository(ChannelReviewer);
  if (await repo.findOneBy({ channelId, userId: u.id })) {
    throw createError({ statusCode: 400, statusMessage: "Already assigned" });
  }
  await repo.save({ channelId, userId: u.id });
  logAudit({
    organizationId: campaign.organizationId,
    campaignId,
    actorId: user.id,
    action: "campaign.channel.reviewer.add",
    target: `${channel.name}: ${u.email}`,
  });
  notify(u.id, "channel.assigned", {
    link: `/orgs/undefined/campaigns/${campaignId}`,
    data: {
      channel: channel.name,
      campaign: campaign.name || campaign.expectedTitle,
    },
  });
  return { ok: true };
}

/** Remove a reviewer from a channel (manager only). */
export async function removeChannelReviewer(
  user: Pick<AuthUser, "id">,
  campaign: Campaign,
  rights: CampaignRights,
  channelId: number,
  userId: string,
): Promise<OkResponse> {
  const campaignId = campaign.id;
  requireManage(rights);
  const channel = await AppDataSource.getRepository(CampaignChannel).findOneBy({
    id: channelId,
    campaignId,
  });
  if (!channel) {
    throw createError({ statusCode: 404, statusMessage: "Channel not found" });
  }
  await AppDataSource.getRepository(ChannelReviewer).delete({
    channelId,
    userId,
  });
  logAudit({
    organizationId: campaign.organizationId,
    campaignId,
    actorId: user.id,
    action: "campaign.channel.reviewer.remove",
    target: `${channel.name}: ${userId}`,
  });
  return { ok: true };
}

/**
 * Assign invoices to a channel (or clearChannel with channelId: null). Manager only;
 * every invoice must belong to this campaign and the channel (when given) too.
 */
export async function assignInvoicesToChannel(
  rights: CampaignRights,
  campaignId: number,
  body: AssignChannelBody,
): Promise<OkResponse> {
  requireManage(rights);
  const ids = (body?.invoiceIds ?? []).filter((n) => Number.isFinite(n));
  if (!ids.length) {
    throw createError({ statusCode: 400, statusMessage: "No invoices given" });
  }
  const gid = body?.channelId == null ? null : Number(body.channelId);
  if (gid != null) {
    const g = await AppDataSource.getRepository(CampaignChannel).findOneBy({
      id: gid,
      campaignId,
    });
    if (!g) {
      throw createError({
        statusCode: 404,
        statusMessage: "Channel not found",
      });
    }
  }
  await AppDataSource.getRepository(Invoice).update(
    { id: In(ids), campaignId },
    { channelId: gid },
  );
  return { ok: true };
}
