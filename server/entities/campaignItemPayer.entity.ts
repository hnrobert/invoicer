import { Column, Entity, Index, PrimaryGeneratedColumn } from "typeorm";

/**
 * One person who paid for a campaign item out of pocket (垫付人). An item has
 * any number of them; each holds the part of the item's total this person
 * advanced, or NULL when the part is left to the automatic even split of what
 * the others did not take (see `payerShares` in shared/payers.ts). `user_id`
 * links the organisation member the payer was picked from when they were.
 */
@Entity({ name: "campaign_item_payers" })
@Index("idx_campaign_item_payers_item", ["itemId"])
export class CampaignItemPayer {
  @PrimaryGeneratedColumn("increment", {
    type: "integer",
    primaryKeyConstraintName: "pk_campaign_item_payers",
  })
  id!: number;

  /** FK into campaign_items; deleted together with the item. */
  @Column({ name: "item_id", type: "integer", nullable: false })
  itemId!: number;

  /** Organisation member (plain text FK into Better Auth `user`); null when typed by hand. */
  @Column({ name: "user_id", type: "text", nullable: true })
  userId!: string | null;

  /** The real name that goes on the claim form. */
  @Column({ type: "text", nullable: false })
  name!: string;

  /** This person's part of the item total; null = automatic even split. */
  @Column({ type: "double precision", nullable: true })
  amount!: number | null;

  @Column({
    name: "created_at",
    type: "timestamp",
    default: () => "CURRENT_TIMESTAMP",
  })
  createdAt!: Date;
}
