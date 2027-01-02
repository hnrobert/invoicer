/**
 * API contract types — the single source of truth for every custom endpoint's
 * request body and response, imported by ALL THREE layers:
 *
 *   server/api/**      readBody<XxxBody>
 *   server/service/**  input params + return annotations
 *   client (pages/composables)  $fetch<XxxResponse>
 *
 * Before this file each layer declared its own inline literal, so the client
 * and server shapes could (and did) drift. Wire shapes for Better Auth's own
 * /api/auth/* endpoints stay in ./types.ts.
 */
import type {
  AuthUser,
  CampaignPublic,
  CampaignRights,
  CampaignStatus,
  CampaignVisibility,
  InvoicePublic,
  InvoiceTitlePublic,
} from "./types";

/** Boilerplate success flag every handler returns. */
export interface OkResponse {
  ok: true;
}

// ── shared element shapes ──────────────────────────────────────────────────

/** A linked account email (Settings → Emails). */
export interface AccountEmail {
  email: string;
  primary: boolean;
  /** Secondary emails: verified means control was proven via the emailed code. */
  verified: boolean;
}

export interface CollaboratorPublic {
  userId: string;
  name: string;
  email: string;
  createdAt?: string;
}

export interface ChannelReviewerPublic {
  userId: string;
  name: string;
  email: string;
}

export interface CampaignChannelPublic {
  id: number;
  name: string;
  reviewers: ChannelReviewerPublic[];
}

/** One person who paid for an item; `amount` null = automatic even split (see shared/payers.ts). */
export interface ItemPayer {
  userId: string | null;
  name: string;
  amount: number | null;
}

/** A reimbursement item (报销条目) — one project with attached invoices. */
export interface ItemPublic {
  id: number;
  name: string;
  channelId: number | null;
  /** Who paid for it, in the order they were added. */
  payers: ItemPayer[];
  note: string | null;
  /** Item count (数量), stored separately from the name. */
  quantity: number | null;
  /** Claim completeness policy for this item (both default true). */
  requireInvoice?: boolean;
  requireEvidence?: boolean;
  /** Sum of attached invoices' counted amounts (null when none counted). */
  actualTotal: number | null;
  /** Whether at least one formal invoice is attached. */
  hasInvoice: boolean;
  /** Whether at least one quotation / order-screenshot is attached. */
  hasEvidence: boolean;
  /** Sum of attached EVIDENCE files' amounts (order screenshots/quotations;
   * null when none carried a readable amount) — compared against
   * actualTotal to flag invoice↔evidence mismatches. */
  evidenceTotal: number | null;
  invoiceCount: number;
}

export interface CustomRolePublic {
  name: string;
  baseRole: string;
  permissions: string[];
}

export interface OrgTransferPublic {
  id: number;
  campaignId: number;
  campaign: string;
  incoming: boolean;
  fromOrg: string;
  toOrg: string;
  createdAt: string;
}

export interface AuditLogPublic {
  id: number;
  action: string;
  target: string;
  meta: Record<string, unknown>;
  actorName: string;
  actorEmail: string;
  campaignId: number | null;
  organizationId: string | null;
  createdAt: string;
}

export interface NotificationPublic {
  id: number;
  type: string;
  link: string;
  data: Record<string, unknown>;
  read: boolean;
  createdAt: string;
}

export interface AdminUserPublic {
  id: string;
  name: string;
  email: string;
  verified: boolean;
  isSuperAdmin: boolean;
  createdAt: string;
}

/** GET /api/admin/users/:id — full profile for the detail dialog. */
export interface AdminUserDetailResponse extends OkResponse {
  user: AdminUserPublic;
  providers: string[];
  passkeys: {
    id: number;
    deviceType: string | null;
    backedUp: boolean;
    createdAt: string;
  }[];
  organizations: { id: string; name: string; slug: string; role: string }[];
  invoiceCount: number;
  campaignCount: number;
  isEnvAdmin: boolean;
}

/** POST /api/admin/users — admin creates an account (email+password login). */
export interface AdminUserCreateBody {
  name?: string;
  email?: string;
  password?: string;
}

/** PUT /api/admin/users/:id */
export interface AdminUserUpdateBody {
  name?: string;
  email?: string;
  emailVerified?: boolean;
}

/** PUT /api/admin/users/:id/password — admin sets a new password. */
export interface AdminPasswordBody {
  password?: string;
}

/** PUT /api/admin/users/:id/superadmin */
export interface AdminGrantBody {
  grant?: boolean;
}

/** Explore plaza card — a campaign plus its org display name. */
export interface ExploreItem extends CampaignPublic {
  orgName: string | null;
}

// ── request bodies ─────────────────────────────────────────────────────────

/** POST /api/campaign */
export interface CreateCampaignBody {
  title?: string;
  tax_id?: string;
  organization_id?: string;
  name?: string;
  title_ids?: number[];
}

/** PUT /api/campaigns/:id */
export interface UpdateCampaignBody {
  visibility?: string;
  searchable?: boolean;
  status?: string;
  deadline?: string | null;
  name?: string;
  /** Participant roster rows [{en,zh,id}] as a JSON string. */
  participants?: string;
}

/** POST /api/campaigns/:id/review/:invoiceId */
export interface ReviewBody {
  decision?: string;
  manual_amount?: number | string;
}

/** POST /api/campaigns/:id/invoices/group */
export interface AssignChannelBody {
  invoiceIds?: number[];
  channelId?: number | null;
}

/** POST /api/campaigns/:id/transfer + :id/collaborators + groups… */
export interface EmailBody {
  email?: string;
}

export interface ChannelCreateBody {
  name?: string;
}

/** POST /api/campaigns/:id/items */
export interface ItemPayerInput {
  /** Organisation member picked; null when the name was typed. */
  userId?: string | null;
  /** Real name for the claim form; filled from the member when empty. */
  name?: string;
  /** This person's part; omitted = automatic even split. */
  amount?: number | string | null;
}

export interface ItemCreateBody {
  name?: string;
  channelId?: number | null;
  /** Replaces the whole payer list; absent = untouched, [] = none. */
  payers?: ItemPayerInput[];
  /** Single payer by name — the older shape; used only when `payers` is absent. */
  payer?: string;
  note?: string;
  quantity?: number | null;
  requireInvoice?: boolean;
  requireEvidence?: boolean;
}

/** PUT /api/campaigns/:id/items/:itemId — same shape, all fields optional. */
export type ItemUpdateBody = ItemCreateBody;

/** POST /api/campaigns/:id/invoices/item */
export interface AssignItemBody {
  invoiceIds?: number[];
  itemId?: number | null;
}

export interface TransferRequestBody {
  target_org_id?: string;
}

/** POST /api/campaigns/:id/report + /api/mail/test */
export interface RecipientBody {
  to?: string;
}

/** PUT /api/orgs/:orgId/visibility */
export interface OrgVisibilityBody {
  visibility?: string;
}

/** PUT /api/orgs/:orgId/signature — data URL of the head signature image,
 *  or null to clear it. */
export interface OrgSignatureBody {
  data?: string | null;
}

/** PUT /api/account/avatar — {data: dataUrl|null} (png/jpeg/webp/gif). */
export interface AvatarBody {
  data: string | null;
}

/** PUT /api/account/avatar */
export interface AvatarResponse extends OkResponse {
  /** The user's `image`: our /api/avatar/<id>?v=… route, or null. */
  image: string | null;
}

/** GET /api/orgs/:orgId/signature */
export interface OrgSignatureResponse extends OkResponse {
  /** data:image/png;base64,… (null = none on file) */
  data: string | null;
}

/** POST /api/orgs/:orgId/roles */
export interface RoleCreateBody {
  name?: string;
  baseRole?: string;
  permissions?: string[];
}

/** PUT /api/orgs/:orgId/roles/:name */
export interface RoleUpdateBody {
  permissions?: string[];
}

/** POST /api/titles — the six stored-title fields + ownership routing. */
export interface TitleCreateBody {
  ownerType?: string;
  orgId?: string;
  title?: string;
  taxId?: string;
  bankName?: string;
  bankAccount?: string;
  address?: string;
  phone?: string;
}

/** POST /api/account/emails/* — the 6-digit code flow. */
export interface VerifyCodeBody {
  email?: string;
  code?: string;
}

// ── responses ──────────────────────────────────────────────────────────────

export interface CreateCampaignResponse extends OkResponse {
  campaign_id: number;
}

/** POST /api/campaigns/:id/transfer */
export interface TransferRequestResponse extends OkResponse {
  transfer_id: number;
}

/** PUT /api/campaigns/:id — the saved settings echo. */
export interface CampaignSettingsResponse extends OkResponse {
  campaign: {
    id: number;
    visibility: CampaignVisibility;
    searchable: boolean;
    status: CampaignStatus;
    deadline: string | null;
    name: string;
    visibilityConfirmed: boolean;
    /** Roster rows [{en,zh,id}] as JSON text. */
    participants?: string;
  };
}

export interface CampaignsResponse extends OkResponse {
  personal: CampaignPublic[];
  organizations: CampaignPublic[];
  collaborations: CampaignPublic[];
}

/** GET /api/campaigns/:id — the live campaign workspace payload. */
export interface CampaignDetailResponse extends OkResponse {
  name: string;
  /** Roster rows [{en,zh,id}] JSON text (claim package export). */
  participants?: string;
  expected_title: string;
  expected_tax_id: string | null;
  organization_id: string | null;
  org_slug: string | null;
  campaign_user_id: string;
  visibility: CampaignVisibility;
  status: CampaignStatus;
  searchable: boolean;
  rights: CampaignRights;
  flow: "direct" | "submit";
  titles: InvoiceTitlePublic[];
  scoped_to_me: boolean;
  invoices: InvoicePublic[];
  my_channel_ids: number[];
  total_amount: number;
  has_pending: boolean;
}

export interface UploadResponse extends OkResponse {
  results: InvoicePublic[];
}

export interface ClearResponse extends OkResponse {
  msg: string;
}

export interface ReviewResponse extends OkResponse {
  record: InvoicePublic;
  total_amount: number;
}

export interface SubmitResponse extends OkResponse {
  record: InvoicePublic;
}

export interface SubmitAllResponse extends OkResponse {
  submitted: number;
}

export interface ReportResponse extends OkResponse {
  messageId: string;
  total: number;
  count: number;
  warning?: string;
}

export interface CollaboratorsResponse extends OkResponse {
  collaborators: CollaboratorPublic[];
}

export interface CollaboratorAddResponse extends OkResponse {
  collaborator: Omit<CollaboratorPublic, "createdAt">;
}

export interface ChannelsResponse extends OkResponse {
  channels: CampaignChannelPublic[];
}

export interface ChannelCreateResponse extends OkResponse {
  channel: { id: number; name: string };
}

/** GET /api/campaigns/:id/items/proposal — files: ProposalFile as the client
 *  sees them; clusters / leftover: shared/automatch.ts. */
export interface ItemProposalResponse extends OkResponse {
  clusters: import("./automatch").ProposalCluster[];
  leftover: import("./automatch").ProposalLeftover[];
  files: {
    id: number;
    kind: "invoice" | "receipt" | "quotation";
    filename: string;
    amount: number | null;
    merchant: string | null;
  }[];
  /** Files still being recognised — not proposed yet. */
  inFlight: number;
}

/** One confirmed group: new item (`name`), or an existing one (`itemId`). */
export interface ItemConfirmGroup {
  name?: string;
  itemId?: number | null;
  invoiceIds: number[];
}

/** POST /api/campaigns/:id/items/confirm */
export interface ItemConfirmBody {
  groups?: ItemConfirmGroup[];
}

export interface ItemConfirmResponse extends OkResponse {
  items: ItemPublic[];
}

/** DELETE /api/campaigns/:id — body `{ confirm: <campaign name> }`. */
export interface CampaignDeleteBody {
  confirm?: string;
}

export interface CampaignDeleteResponse extends OkResponse {
  msg: string;
  /** Uploaded files removed with the campaign. */
  files: number;
}

export interface ItemsResponse extends OkResponse {
  items: ItemPublic[];
}

export interface ItemMutationResponse extends OkResponse {
  item: ItemPublic;
}

export interface RolesResponse extends OkResponse {
  roles: CustomRolePublic[];
}

export interface OrgTransfersResponse extends OkResponse {
  transfers: OrgTransferPublic[];
}

export interface VisibilityResponse extends OkResponse {
  visibility: "public" | "private";
}

/** An organisation member, named the way a claim form should show them. */
export interface OrgMemberName {
  userId: string;
  /** Username. */
  name: string;
  /** Display name when the account set one, else the username. */
  displayName: string;
}

/** A user as offered by the member search — no e-mail address. */
export interface OrgMemberSearchItem {
  userId: string;
  /** Username. */
  name: string;
  /** Display name when the account set one, else the username. */
  displayName: string;
  /** Profile picture, or null. */
  image: string | null;
}

/** GET /api/orgs/:orgId/members/search?q= */
export interface OrgMemberSearchResponse extends OkResponse {
  users: OrgMemberSearchItem[];
}

/** POST /api/orgs/:orgId/members — add an existing user (Owner/Admin). */
export interface OrgMemberAddBody {
  userId: string;
  role: string;
}

/** GET /api/orgs/:orgId/members */
export interface OrgMembersResponse extends OkResponse {
  members: OrgMemberName[];
}

/** A personal access token as listed in Settings — never the secret itself. */
export interface AccessTokenPublic {
  id: number;
  name: string;
  /** First characters of the secret, to tell tokens apart. */
  prefix: string;
  createdAt: string;
  lastUsedAt: string | null;
  /** Null = no expiry. */
  expiresAt: string | null;
}

/** GET /api/account/tokens */
export interface TokensResponse extends OkResponse {
  tokens: AccessTokenPublic[];
}

/** POST /api/account/tokens — the secret comes back once, in the response. */
export interface AccessTokenCreatedResponse extends OkResponse {
  token: AccessTokenPublic;
  secret: string;
}

export interface AccessTokenCreateBody {
  name?: string;
  /** Omitted, null or 0 = no expiry. */
  expiresInDays?: number | null;
}

/** GET /api/titles?scope=personal|site|org */
export interface TitlesListResponse extends OkResponse {
  titles: InvoiceTitlePublic[];
}

/** GET /api/titles (grouped — the campaign-creation picker). */
export interface TitlesGroupedResponse extends OkResponse {
  personal: InvoiceTitlePublic[];
  site: InvoiceTitlePublic[];
  organizations: { orgId: string; titles: InvoiceTitlePublic[] }[];
}

export interface TitleCreateResponse extends OkResponse {
  id: number;
}

export interface AuditResponse extends OkResponse {
  logs: AuditLogPublic[];
}

export interface ExploreResponse extends OkResponse {
  campaigns: ExploreItem[];
}

export interface NotificationsResponse extends OkResponse {
  unread: number;
  notifications: NotificationPublic[];
}

export interface AdminUsersResponse extends OkResponse {
  users: AdminUserPublic[];
}

export interface EmailsResponse extends OkResponse {
  emails: AccountEmail[];
}

export interface InvoiceTextResponse extends OkResponse {
  filename: string;
  text: string;
}

/** GET /api/me */
export interface MeResponse {
  user: AuthUser | null;
  isAdmin: boolean;
}
