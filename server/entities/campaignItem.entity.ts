import { Column, Entity, Index, PrimaryGeneratedColumn } from "typeorm";

/**
 * A reimbursement item (报销条目) inside one campaign — one project per item
 * (e.g. "定制迎新扇子 · 团委"): an invoice plus its same-price quotation/receipt
 * evidence. Invoice files attach to items as supporting evidence
 * (`invoices.item_id`); the item's actual total is the sum of its attached
 * invoices. `channelId` reuses campaign channels as the channel (团委/CS…).
 * Identity is the `id` — names are free-form display text and may repeat
 * (two same-named purchases are two items).
 */
@Entity({ name: "campaign_items" })
@Index("idx_campaign_items_campaign", ["campaignId"])
export class CampaignItem {
  @PrimaryGeneratedColumn("increment", {
    type: "integer",
    primaryKeyConstraintName: "pk_campaign_items",
  })
  id!: number;

  @Column({ name: "campaign_id", type: "integer", nullable: false })
  campaignId!: number;

  @Column({ type: "text", nullable: false })
  name!: string;

  /** Channel (FK into campaign_channels; null = no channel). */
  @Column({ name: "channel_id", type: "integer", nullable: true })
  channelId!: number | null;

  @Column({ type: "text", nullable: true })
  note!: string | null;

  /**
   * Who created the item (plain text FK into Better Auth `user`); null for
   * items that predate the column. A member may attach their OWN uploads to
   * an item they created; managers may do so to any.
   */
  @Column({ name: "user_id", type: "text", nullable: true })
  userId!: string | null;

  /** Item count (数量) — stored separately from the name; feeds the claim
   * form's Quantity column directly instead of being parsed from the name. */
  @Column({ type: "integer", nullable: true })
  quantity!: number | null;

  /** Claim completeness policy: warn when no formal invoice is attached. */
  @Column({
    name: "require_invoice",
    type: "boolean",
    nullable: false,
    default: true,
  })
  requireInvoice!: boolean;

  /** Claim completeness policy: warn when no quotation / order screenshot. */
  @Column({
    name: "require_evidence",
    type: "boolean",
    nullable: false,
    default: true,
  })
  requireEvidence!: boolean;

  @Column({
    name: "created_at",
    type: "timestamp",
    default: () => "CURRENT_TIMESTAMP",
  })
  createdAt!: Date;
}
