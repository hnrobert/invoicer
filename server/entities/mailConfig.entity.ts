import { Column, Entity, Index, PrimaryGeneratedColumn } from "typeorm";

/**
 * Site-wide SMTP config for emailing audit reports. Stored as a single row
 * keyed by the reserved `userId = 0` (no real user has id 0) — same pattern as
 * the reference project. SMTP-only (no HTTP-webhook provider).
 */
@Entity({ name: "mail_configs" })
@Index("uq_mail_configs_user", ["userId"], { unique: true })
export class MailConfig {
  @PrimaryGeneratedColumn("increment", {
    type: "integer",
    primaryKeyConstraintName: "pk_mail_configs",
  })
  id!: number;

  /** Reserved site-wide owner id. */
  @Column({ name: "user_id", type: "integer", nullable: false })
  userId!: number;

  // --- SMTP server ---
  @Column({ name: "smtp_server", type: "text", default: "" })
  smtpServer!: string;

  @Column({ name: "smtp_port", type: "integer", default: 465 })
  smtpPort!: number;

  /** Implicit TLS (direct socket TLS, typically port 465). */
  @Column({ name: "use_ssl", type: "boolean", default: true })
  useSsl!: boolean;

  /** Upgrade via STARTTLS (typically port 587/25). */
  @Column({ name: "use_tls", type: "boolean", default: false })
  useTls!: boolean;

  /** Authenticate with sender_email / sender_password. */
  @Column({ name: "use_password", type: "boolean", default: true })
  usePassword!: boolean;

  // --- Sender ---
  @Column({ name: "sender_email", type: "text", default: "" })
  senderEmail!: string;

  @Column({ name: "sender_email_display", type: "text", default: "" })
  senderEmailDisplay!: string;

  @Column({ name: "sender_domain", type: "text", default: "" })
  senderDomain!: string;

  @Column({ name: "sender_password", type: "text", default: "" })
  senderPassword!: string;

  // --- Limits (0 = no limit, the default) ---
  @Column({ name: "max_len_recipient_email", type: "integer", default: 0 })
  maxLenRecipientEmail!: number;

  @Column({ name: "max_len_subject", type: "integer", default: 0 })
  maxLenSubject!: number;

  @Column({ name: "max_len_body", type: "integer", default: 0 })
  maxLenBody!: number;

  // --- POST webhook (provider === 'post') ---
  @Column({ type: "text", default: "smtp" })
  provider!: string; // 'smtp' | 'post'

  @Column({ name: "post_url", type: "text", default: "" })
  postUrl!: string;

  /** email-poster preset name ('smtogo' | 'generic') used when no FieldMap is stored. */
  @Column({ name: "post_schema", type: "text", default: "smtogo" })
  postSchema!: string;

  @Column({ name: "post_auth_token", type: "text", default: "" })
  postAuthToken!: string;

  /**
   * email-poster FieldMap as JSON (logical field → downstream key), edited by
   * the visual interface editor. When empty, the effective map is the preset
   * named by `post_schema` (anything unrecognized → smtogo). Once non-empty,
   * this column is authoritative.
   */
  @Column({ name: "post_field_map", type: "text", default: "" })
  postFieldMap!: string;

  /**
   * The post-schemas library (email-poster `PostSchema[]`) as JSON — the named
   * field maps the operator switches between / adds / renames / deletes in the
   * editor. Stored server-side (shared, not per-browser). Empty string = never
   * stored; `'[]'` = explicitly cleared.
   */
  @Column({ name: "post_schemas", type: "text", default: "" })
  postSchemas!: string;

  @Column({
    name: "created_at",
    type: "timestamp",
    default: () => "CURRENT_TIMESTAMP",
  })
  createdAt!: Date;

  @Column({
    name: "updated_at",
    type: "timestamp",
    default: () => "CURRENT_TIMESTAMP",
    onUpdate: "CURRENT_TIMESTAMP",
  })
  updatedAt!: Date;
}
