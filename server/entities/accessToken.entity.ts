import { Column, Entity, Index, PrimaryGeneratedColumn } from "typeorm";

/**
 * A personal access token (个人访问令牌) — a long-lived credential a user
 * creates for scripts and AI clients (the MCP endpoint, `curl` uploads). Only
 * the SHA-256 of the secret is stored; `prefix` is what the settings page
 * shows so a user can tell their tokens apart. Sent as
 * `Authorization: Bearer <secret>`, it carries the same rights as the user.
 */
@Entity({ name: "access_tokens" })
@Index("uq_access_tokens_hash", ["tokenHash"], { unique: true })
@Index("idx_access_tokens_user", ["userId"])
export class AccessToken {
  @PrimaryGeneratedColumn("increment", {
    type: "integer",
    primaryKeyConstraintName: "pk_access_tokens",
  })
  id!: number;

  /** Owner (plain text FK into Better Auth `user`). */
  @Column({ name: "user_id", type: "text", nullable: false })
  userId!: string;

  /** What the token is for, as typed by the user. */
  @Column({ type: "text", nullable: false })
  name!: string;

  /** Hex SHA-256 of the secret. */
  @Column({ name: "token_hash", type: "text", nullable: false })
  tokenHash!: string;

  /** First characters of the secret, for display only. */
  @Column({ type: "text", nullable: false })
  prefix!: string;

  @Column({
    name: "created_at",
    type: "timestamp",
    default: () => "CURRENT_TIMESTAMP",
  })
  createdAt!: Date;

  @Column({ name: "last_used_at", type: "timestamp", nullable: true })
  lastUsedAt!: Date | null;

  /** Null = no expiry. */
  @Column({ name: "expires_at", type: "timestamp", nullable: true })
  expiresAt!: Date | null;

  /** Set when the user revokes the token; such a token never authenticates. */
  @Column({ name: "revoked_at", type: "timestamp", nullable: true })
  revokedAt!: Date | null;
}
