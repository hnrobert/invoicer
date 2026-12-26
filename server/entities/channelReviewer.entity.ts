import { Column, Entity, Index, PrimaryGeneratedColumn } from "typeorm";

/**
 * Assignment of a user (org role "reviewer") to a campaign channel — the
 * many-to-many edge "channel ↔ reviewer". A reviewer may hold several channels;
 * a channel may hold several reviewers.
 */
@Entity({ name: "channel_reviewers" })
@Index("uq_channel_reviewers", ["channelId", "userId"], { unique: true })
@Index("idx_channel_reviewers_user", ["userId"])
export class ChannelReviewer {
  @PrimaryGeneratedColumn("increment", {
    type: "integer",
    primaryKeyConstraintName: "pk_channel_reviewers",
  })
  id!: number;

  @Column({ name: "channel_id", type: "integer", nullable: false })
  channelId!: number;

  /** The assigned reviewer (plain text FK into Better Auth `user`). */
  @Column({ name: "user_id", type: "text", nullable: false })
  userId!: string;

  @Column({
    name: "created_at",
    type: "timestamp",
    default: () => "CURRENT_TIMESTAMP",
  })
  createdAt!: Date;
}
