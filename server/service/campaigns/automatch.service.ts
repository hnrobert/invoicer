import { In, type EntityManager } from "typeorm";
import { AppDataSource } from "#server/utils/database";
import { Invoice } from "#server/entities/invoice.entity";
import { CampaignItem } from "#server/entities/campaignItem.entity";
import type { Campaign } from "#server/entities/campaign.entity";
import { logAudit } from "#server/utils/audit";
import {
  proposeClusters,
  type ExistingAnchor,
  type ProposalFile,
} from "#shared/automatch";
import { listItems } from "./items.service";
import type {
  ItemConfirmBody,
  ItemConfirmResponse,
  ItemProposalResponse,
} from "#shared/api";
import type { AuthUser, CampaignRights } from "#shared/types";

/**
 * Item matching, in two steps: the server PROPOSES which unattached files
 * belong together (`getItemProposal` — the pure matcher in shared/automatch.ts
 * over the campaign's files, nothing is written), and the user CONFIRMS
 * (`confirmItemProposal`), which creates the items and attaches the files in
 * one transaction. Nothing here runs on its own: no item is ever created
 * behind the user's back.
 */

/** What the operator sees: a typed amount beats the recognised one. */
const amountOf = (i: Invoice): number | null =>
  i.manualAmount ?? i.extractedAmount;

const toFile = (i: Invoice): ProposalFile => ({
  id: i.id,
  kind: i.kind,
  amount: amountOf(i),
  text: i.rawText ?? "",
  merchant: i.extractedMerchant,
  orderNo: i.extractedOrderNo,
  filename: i.filename,
});

const isBill = (i: Invoice) => i.kind === "invoice";

/** The proposal for a campaign's unattached files. Files still being
 *  recognised are counted but not proposed yet. */
export async function getItemProposal(
  campaignId: number,
): Promise<ItemProposalResponse> {
  const repo = AppDataSource.getRepository(Invoice);
  const rows = await repo.find({ where: { campaignId }, order: { id: "asc" } });
  const inFlight = rows.filter(
    (i) => i.status === "pending" || i.status === "processing",
  );
  const idle = rows.filter((i) => !inFlight.includes(i));
  const loose = idle.filter((i) => i.itemId == null);
  const items = await AppDataSource.getRepository(CampaignItem).find({
    where: { campaignId },
    order: { id: "asc" },
  });
  const existing: ExistingAnchor[] = items.map((it) => ({
    itemId: it.id,
    name: it.name,
    bills: idle.filter((r) => r.itemId === it.id && isBill(r)).map(toFile),
    evs: idle.filter((r) => r.itemId === it.id && !isBill(r)).map(toFile),
  }));
  const proposal = proposeClusters({
    bills: loose.filter(isBill).map(toFile),
    evs: loose.filter((i) => !isBill(i)).map(toFile),
    existing,
    existingNames: items.map((i) => i.name),
  });
  return {
    ok: true,
    ...proposal,
    files: loose.map((r) => ({
      id: r.id,
      kind: r.kind,
      filename: r.filename,
      amount: amountOf(r),
      merchant: r.extractedMerchant,
    })),
    inFlight: inFlight.length,
  };
}

/** `name`, or `name (2)`, `name (3)`… when the campaign already has it. */
async function uniqueItemName(
  em: EntityManager,
  campaignId: number,
  wanted: string | undefined,
): Promise<string> {
  const base = (wanted ?? "").trim().slice(0, 60) || "未命名条目";
  const taken = new Set(
    (
      await em.getRepository(CampaignItem).find({
        where: { campaignId },
        select: { name: true },
      })
    ).map((i) => i.name.toLowerCase()),
  );
  if (!taken.has(base.toLowerCase())) return base;
  for (let n = 2; ; n++) {
    const candidate = `${base} (${n})`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}

/**
 * Create the confirmed items and attach their files, all or nothing.
 *
 * Who may do what: a manager may group any unattached file and attach to any
 * item. Anyone else who may upload may only group files THEY uploaded, and
 * only attach them to items they created themselves.
 */
export async function confirmItemProposal(
  user: Pick<AuthUser, "id">,
  campaign: Campaign,
  rights: CampaignRights,
  body: ItemConfirmBody | undefined,
): Promise<ItemConfirmResponse> {
  if (!rights.canManage && !rights.canUpload) {
    throw createError({ statusCode: 403, statusMessage: "Forbidden" });
  }
  const groups = (body?.groups ?? []).filter(
    (g) => g && Array.isArray(g.invoiceIds) && g.invoiceIds.length > 0,
  );
  if (!groups.length) {
    throw createError({ statusCode: 400, statusMessage: "No files given" });
  }
  const ids = groups.flatMap((g) => g.invoiceIds.map(Number));
  if (new Set(ids).size !== ids.length) {
    throw createError({
      statusCode: 400,
      statusMessage: "A file is in two groups",
    });
  }

  const repo = AppDataSource.getRepository(Invoice);
  const itemRepo = AppDataSource.getRepository(CampaignItem);
  const files = await repo.findBy({ id: In(ids), campaignId: campaign.id });
  if (files.length !== ids.length) {
    throw createError({ statusCode: 404, statusMessage: "File not found" });
  }
  const targetIds = [
    ...new Set(
      groups.filter((g) => g.itemId != null).map((g) => Number(g.itemId)),
    ),
  ];
  const targets = targetIds.length
    ? await itemRepo.findBy({ id: In(targetIds), campaignId: campaign.id })
    : [];
  if (targets.length !== targetIds.length) {
    throw createError({ statusCode: 404, statusMessage: "Item not found" });
  }

  if (!rights.canManage) {
    const mine = new Set(
      files.filter((f) => f.uploaderId === user.id).map((f) => f.id),
    );
    const myItems = new Set(
      targets.filter((i) => i.userId === user.id).map((i) => i.id),
    );
    for (const g of groups) {
      if (g.itemId != null && !myItems.has(Number(g.itemId))) {
        throw createError({ statusCode: 403, statusMessage: "Not your item" });
      }
      if (!g.invoiceIds.every((id) => mine.has(Number(id)))) {
        throw createError({
          statusCode: 403,
          statusMessage: "Not your upload",
        });
      }
    }
  }

  const created: number[] = [];
  const touched = new Set<number>();
  await AppDataSource.transaction(async (em) => {
    for (const g of groups) {
      let itemId = g.itemId == null ? null : Number(g.itemId);
      if (itemId == null) {
        const it = await em.getRepository(CampaignItem).save(
          em.getRepository(CampaignItem).create({
            campaignId: campaign.id,
            name: await uniqueItemName(em, campaign.id, g.name),
            userId: user.id,
          } as CampaignItem),
        );
        itemId = it.id;
        created.push(it.id);
      }
      // only a file of THIS campaign that is still unattached moves; fewer
      // rows moved than asked means someone attached it meanwhile
      const moved = await em
        .getRepository(Invoice)
        .createQueryBuilder()
        .update()
        .set({ itemId })
        .where("id IN (:...ids) AND campaign_id = :cid AND item_id IS NULL", {
          ids: g.invoiceIds.map(Number),
          cid: campaign.id,
        })
        .execute();
      if (moved.affected !== g.invoiceIds.length) {
        throw createError({
          statusCode: 409,
          statusMessage: "File already attached",
        });
      }
      touched.add(itemId);
    }
  });

  logAudit({
    organizationId: campaign.organizationId,
    campaignId: campaign.id,
    actorId: user.id,
    action: "campaign.item.confirm",
    target: `campaign #${campaign.id}`,
    meta: { created: created.length, attached: ids.length },
  });
  const all = await listItems(campaign.id);
  return { ok: true, items: all.items.filter((i) => touched.has(i.id)) };
}
