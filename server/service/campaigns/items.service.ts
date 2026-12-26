import { In } from "typeorm";
import { AppDataSource } from "#server/utils/database";
import { CampaignItem } from "#server/entities/campaignItem.entity";
import { CampaignItemPayer } from "#server/entities/campaignItemPayer.entity";
import { CampaignChannel } from "#server/entities/campaignChannel.entity";
import { Invoice } from "#server/entities/invoice.entity";
import type { Campaign } from "#server/entities/campaign.entity";
import { isOrgMember } from "#server/utils/campaign";
import { sqlGet } from "#server/utils/auth";
import { logAudit } from "#server/utils/audit";
import { payersOverTotal } from "#shared/payers";
import type {
  AssignItemBody,
  ItemCreateBody,
  ItemMutationResponse,
  ItemPayer,
  ItemPublic,
  ItemsResponse,
  OkResponse,
} from "#shared/api";
import type { AuthUser, CampaignRights } from "#shared/types";

function requireManage(rights: CampaignRights): void {
  if (!rights.canManage) {
    throw createError({ statusCode: 403, statusMessage: "Managers only" });
  }
}

/** A payer row as stored — the item id is added on insert. */
type PayerRow = Pick<CampaignItemPayer, "userId" | "name" | "amount">;

/**
 * Rollups of one item over its attached files. Only FORMAL INVOICES count
 * toward the actual total — an attached order screenshot / quotation repeats
 * the same purchase and exists for reconciliation, summing both would double
 * the item.
 */
function rollupOf(mine: Invoice[]) {
  const countedAmount = (
    r: Pick<Invoice, "extractedAmount" | "manualAmount">,
  ) => r.manualAmount ?? r.extractedAmount;
  const sum = (xs: (number | null)[]) => {
    const ys = xs.filter((a): a is number => a != null);
    return ys.length
      ? Math.round(ys.reduce((s, a) => s + a, 0) * 100) / 100
      : null;
  };
  return {
    actualTotal: sum(
      mine.filter((r) => r.kind === "invoice").map(countedAmount),
    ),
    evidenceTotal: sum(
      mine.filter((r) => r.kind !== "invoice").map(countedAmount),
    ),
    invoiceCount: mine.length,
    hasInvoice: mine.some((r) => r.kind === "invoice"),
    hasEvidence: mine.some((r) => r.kind !== "invoice"),
  };
}

function toPublic(
  it: CampaignItem,
  payers: ItemPayer[],
  mine: Invoice[],
): ItemPublic {
  const r = rollupOf(mine);
  return {
    id: it.id,
    name: it.name,
    channelId: it.channelId,
    payers,
    note: it.note,
    quantity: it.quantity,
    requireInvoice: it.requireInvoice,
    requireEvidence: it.requireEvidence,
    actualTotal: r.actualTotal,
    evidenceTotal: r.evidenceTotal,
    hasInvoice: r.hasInvoice,
    hasEvidence: r.hasEvidence,
    invoiceCount: r.invoiceCount,
  };
}

const toPayer = (p: CampaignItemPayer): ItemPayer => ({
  userId: p.userId,
  name: p.name,
  amount: p.amount,
});

/** The payers of many items at once, by item id, in the order they were added. */
async function payersByItem(
  itemIds: number[],
): Promise<Map<number, ItemPayer[]>> {
  const map = new Map<number, ItemPayer[]>();
  if (!itemIds.length) return map;
  const rows = await AppDataSource.getRepository(CampaignItemPayer).find({
    where: { itemId: In(itemIds) },
    order: { id: "asc" },
  });
  for (const r of rows) {
    const list = map.get(r.itemId) ?? [];
    list.push(toPayer(r));
    map.set(r.itemId, list);
  }
  return map;
}

/**
 * List the campaign's items with rollups. `actualTotal` sums the counted
 * amounts of attached invoices (null when nothing attached counted yet);
 * `invoiceCount` counts every attached file, receipts included.
 */
export async function listItems(campaignId: number): Promise<ItemsResponse> {
  const items = await AppDataSource.getRepository(CampaignItem).find({
    where: { campaignId },
    order: { id: "asc" },
  });
  const ids = items.map((i) => i.id);
  const attached = ids.length
    ? await AppDataSource.getRepository(Invoice).find({
        where: { itemId: In(ids) },
      })
    : [];
  const payers = await payersByItem(ids);
  return {
    ok: true,
    items: items.map((it) =>
      toPublic(
        it,
        payers.get(it.id) ?? [],
        attached.filter((r) => r.itemId === it.id),
      ),
    ),
  };
}

async function loadItem(
  campaignId: number,
  itemId: number,
): Promise<CampaignItem> {
  const it = await AppDataSource.getRepository(CampaignItem).findOneBy({
    id: itemId,
    campaignId,
  });
  if (!it) throw createError({ statusCode: 404, statusMessage: "Not found" });
  return it;
}

async function validateChannelId(
  campaignId: number,
  channelId: number | null,
): Promise<void> {
  if (channelId == null) return;
  const g = await AppDataSource.getRepository(CampaignChannel).findOneBy({
    id: channelId,
    campaignId,
  });
  if (!g) {
    throw createError({ statusCode: 404, statusMessage: "Channel not found" });
  }
}

/**
 * Check the payers sent for an item. A picked member must belong to the
 * campaign's organisation and lends their account name when none was typed;
 * a typed amount is a number of yuan ≥ 0, and none means the automatic even
 * split (shared/payers.ts). Names are unique within the item — the filter and
 * the claim form address a payer by name.
 */
async function normalizePayers(
  raw: unknown,
  campaign: Campaign,
): Promise<PayerRow[]> {
  const list = Array.isArray(raw) ? raw : [];
  if (list.length > 20) {
    throw createError({ statusCode: 400, statusMessage: "Too many payers" });
  }
  const out: PayerRow[] = [];
  for (const p of list) {
    if (!p || typeof p !== "object") continue;
    const input = p as NonNullable<ItemCreateBody["payers"]>[number];
    const userId =
      typeof input.userId === "string" && input.userId ? input.userId : null;
    let name =
      typeof input.name === "string" ? input.name.trim().slice(0, 40) : "";
    if (userId) {
      if (
        !campaign.organizationId ||
        !(await isOrgMember(campaign.organizationId, userId))
      ) {
        throw createError({
          statusCode: 403,
          statusMessage: "Payer is not a member",
        });
      }
      if (!name) {
        const m = await sqlGet<{ displayName: string | null; name: string }>(
          'SELECT u."displayName" AS "displayName", u."name" AS "name" FROM member m JOIN "user" u ON u."id" = m."userId" WHERE m."organizationId" = $1 AND m."userId" = $2',
          [campaign.organizationId, userId],
        );
        name = (m?.displayName || m?.name || "").slice(0, 40);
      }
    }
    if (!name) {
      throw createError({
        statusCode: 400,
        statusMessage: "Payer name is required",
      });
    }
    if (out.some((o) => o.name === name)) {
      throw createError({ statusCode: 400, statusMessage: "Duplicate payer" });
    }
    const a = input.amount;
    let amount: number | null = null;
    if (a != null && a !== "") {
      amount = Number(a);
      if (!Number.isFinite(amount) || amount < 0) {
        throw createError({
          statusCode: 400,
          statusMessage: "Invalid payer amount",
        });
      }
      amount = Math.round(amount * 100) / 100;
    }
    out.push({ userId, name, amount });
  }
  return out;
}

/** The payers to store with an item, or undefined when the body leaves them alone. */
async function payersFrom(
  body: ItemCreateBody | undefined,
  campaign: Campaign,
): Promise<PayerRow[] | undefined> {
  if (body && "payers" in body) return normalizePayers(body.payers, campaign);
  // the older single-payer shape
  if (body && "payer" in body) {
    const name = (body.payer ?? "").trim().slice(0, 40);
    return name ? [{ userId: null, name, amount: null }] : [];
  }
  return undefined;
}

/** The typed amounts may not add up to more than the item's actual total. */
function checkPayerTotal(payers: PayerRow[], total: number | null): void {
  if (payersOverTotal(payers, total)) {
    throw createError({
      statusCode: 400,
      statusMessage: "Payer amounts exceed the item total",
    });
  }
}

/** Save an item, replacing its payers when new ones were given, and return it with rollups. */
async function savedItem(
  it: CampaignItem,
  payers?: PayerRow[],
): Promise<ItemMutationResponse> {
  await validateChannelId(it.campaignId, it.channelId);
  const saved = await AppDataSource.transaction(async (em) => {
    const s = await em.getRepository(CampaignItem).save(it);
    if (payers) {
      const repo = em.getRepository(CampaignItemPayer);
      await repo.delete({ itemId: s.id });
      if (payers.length)
        await repo.insert(payers.map((p) => ({ ...p, itemId: s.id })));
    }
    return s;
  });
  const mine = await AppDataSource.getRepository(Invoice).find({
    where: { itemId: saved.id },
  });
  const stored = (await payersByItem([saved.id])).get(saved.id) ?? [];
  return { ok: true, item: toPublic(saved, stored, mine) };
}

/** Create an item (manager only). */
export async function createItem(
  user: Pick<AuthUser, "id">,
  campaign: Campaign,
  rights: CampaignRights,
  body: ItemCreateBody,
): Promise<ItemMutationResponse> {
  requireManage(rights);
  const name = (body?.name ?? "").trim().slice(0, 60);
  if (!name) {
    throw createError({ statusCode: 400, statusMessage: "Name is required" });
  }
  const dup = await AppDataSource.getRepository(CampaignItem).findOneBy({
    campaignId: campaign.id,
    name,
  });
  if (dup) {
    throw createError({ statusCode: 400, statusMessage: "Name exists" });
  }
  const payers = (await payersFrom(body, campaign)) ?? [];
  const res = await savedItem(
    {
      campaignId: campaign.id,
      name,
      userId: user.id,
      channelId: body?.channelId == null ? null : Number(body.channelId),
      note: (body?.note ?? "").trim().slice(0, 200) || null,
      requireInvoice: body?.requireInvoice !== false,
      requireEvidence: body?.requireEvidence !== false,
      quantity:
        body?.quantity == null || !Number.isFinite(Number(body.quantity))
          ? null
          : Math.trunc(Number(body.quantity)),
    } as CampaignItem,
    payers,
  );
  logAudit({
    organizationId: campaign.organizationId,
    campaignId: campaign.id,
    actorId: user.id,
    action: "campaign.item.create",
    target: name,
  });
  return res;
}

/** Update an item's mutable fields (manager only; omitted fields untouched). */
export async function updateItem(
  user: Pick<AuthUser, "id">,
  campaign: Campaign,
  rights: CampaignRights,
  itemId: number,
  body: ItemCreateBody,
): Promise<ItemMutationResponse> {
  requireManage(rights);
  const it = await loadItem(campaign.id, itemId);
  if (body?.name != null) {
    const name = body.name.trim().slice(0, 60);
    if (!name) {
      throw createError({ statusCode: 400, statusMessage: "Name is required" });
    }
    it.name = name;
  }
  if ("channelId" in (body ?? {})) it.channelId = body?.channelId ?? null;
  if ("note" in (body ?? {}))
    it.note = (body?.note ?? "").trim().slice(0, 200) || null;
  if ("requireInvoice" in (body ?? {}))
    it.requireInvoice = !!body?.requireInvoice;
  if ("requireEvidence" in (body ?? {}))
    it.requireEvidence = !!body?.requireEvidence;
  // the same rule as on create: empty or not a number clears the quantity
  if ("quantity" in (body ?? {}))
    it.quantity =
      body?.quantity == null || !Number.isFinite(Number(body.quantity))
        ? null
        : Math.trunc(Number(body.quantity));
  const payers = await payersFrom(body, campaign);
  if (payers) {
    const mine = await AppDataSource.getRepository(Invoice).find({
      where: { itemId },
    });
    checkPayerTotal(payers, rollupOf(mine).actualTotal);
  }
  const res = await savedItem(it, payers);
  logAudit({
    organizationId: campaign.organizationId,
    campaignId: campaign.id,
    actorId: user.id,
    action: "campaign.item.update",
    target: it.name,
  });
  return res;
}

/** Delete an item: its invoices detach, files stay. */
export async function deleteItem(
  user: Pick<AuthUser, "id">,
  campaign: Campaign,
  rights: CampaignRights,
  itemId: number,
): Promise<OkResponse> {
  requireManage(rights);
  const it = await loadItem(campaign.id, itemId);
  await AppDataSource.getRepository(Invoice).update(
    { itemId },
    { itemId: null },
  );
  await AppDataSource.transaction(async (em) => {
    await em.getRepository(CampaignItemPayer).delete({ itemId });
    await em.getRepository(CampaignItem).delete({ id: itemId });
  });
  logAudit({
    organizationId: campaign.organizationId,
    campaignId: campaign.id,
    actorId: user.id,
    action: "campaign.item.delete",
    target: it.name,
  });
  return { ok: true };
}

/**
 * Attach invoices to an item (or detach with itemId: null). Manager only;
 * invoices must belong to this campaign and the item too.
 */
export async function assignInvoicesToItem(
  user: Pick<AuthUser, "id">,
  campaign: Campaign,
  rights: CampaignRights,
  body: AssignItemBody,
): Promise<OkResponse> {
  requireManage(rights);
  const campaignId = campaign.id;
  const ids = (body?.invoiceIds ?? []).filter((n) => Number.isFinite(n));
  if (!ids.length) {
    throw createError({ statusCode: 400, statusMessage: "No invoices given" });
  }
  const iid = body?.itemId == null ? null : Number(body.itemId);
  if (iid != null) await loadItem(campaignId, iid);
  await AppDataSource.getRepository(Invoice).update(
    { id: In(ids), campaignId },
    { itemId: iid },
  );
  logAudit({
    organizationId: campaign.organizationId,
    campaignId,
    actorId: user.id,
    action: "campaign.item.assign",
    target: iid == null ? "detached" : `item #${iid}`,
    meta: { files: ids.length },
  });
  return { ok: true };
}
