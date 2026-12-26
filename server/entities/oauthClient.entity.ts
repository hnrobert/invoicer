import { Column, Entity, Index, PrimaryGeneratedColumn } from "typeorm";

/**
 * An MCP (or other) client registered dynamically — RFC 7591, which is how
 * MCP clients join: on first connect a client registers itself with the
 * redirect URIs it listens on, and gets a public `client_id` to use in the
 * authorization-code flow. Public clients only: no secret is ever issued;
 * the code is protected by PKCE.
 */
@Entity({ name: "oauth_clients" })
@Index("uq_oauth_clients_client_id", ["clientId"], { unique: true })
export class OAuthClient {
  @PrimaryGeneratedColumn("increment", {
    type: "integer",
    primaryKeyConstraintName: "pk_oauth_clients",
  })
  id!: number;

  @Column({ name: "client_id", type: "text", nullable: false })
  clientId!: string;

  /** What the consent page shows ("Claude Code", …). */
  @Column({ type: "text", nullable: false })
  name!: string;

  /** JSON array of the exact redirect URIs allowed. */
  @Column({ name: "redirect_uris", type: "text", nullable: false })
  redirectUris!: string;

  @Column({
    name: "created_at",
    type: "timestamp",
    default: () => "CURRENT_TIMESTAMP",
  })
  createdAt!: Date;

  @Column({ name: "last_used_at", type: "timestamp", nullable: true })
  lastUsedAt!: Date | null;

  /** First user who approved this client (plain text FK into `user`). */
  @Column({ name: "created_by", type: "text", nullable: true })
  createdBy!: string | null;
}
