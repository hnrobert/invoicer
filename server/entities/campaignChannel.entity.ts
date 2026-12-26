import { Column, Entity, Index, PrimaryGeneratedColumn } from "typeorm";

/**
 * A named channel of invoices inside one campaign. Channels partition a
 * campaign's invoices so review duty can be delegated: each channel maps to
 * one or more REVIEWERS (org role), and a reviewer may cover several channels.
 */
@Entity({ name: "campaign_channels" })
@Index("uq_campaign_channels_name", ["campaignId", "name"], { unique: true })
@Index("idx_campaign_channels_campaign", ["campaignId"])
export class CampaignChannel {
  @PrimaryGeneratedColumn("increment", {
    type: "integer",
    primaryKeyConstraintName: "pk_campaign_channels",
  })
  id!: number;

  @Column({ name: "campaign_id", type: "integer", nullable: false })
  campaignId!: number;

  @Column({ type: "text", nullable: false })
  name!: string;

  @Column({
    name: "created_at",
    type: "timestamp",
    default: () => "CURRENT_TIMESTAMP",
  })
  createdAt!: Date;
}
