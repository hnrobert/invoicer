<script setup lang="ts">
import type {
  AuditResponse,
  CampaignDetailResponse,
  CollaboratorsResponse,
  ChannelsResponse,
  ItemConfirmBody,
  ItemCreateBody,
  ItemProposalResponse,
  ItemPublic,
  ItemUpdateBody,
  ItemsResponse,
} from "#shared/api";
import type { InvoicePublic } from "#shared/types";
import { pickUploads } from "~/lib/uploadAccept";

// GitHub repo-style campaign page: breadcrumb header (org / campaign) with
// visibility + status badges and the export/report actions, then tabs —
// Invoices (upload + results + submit/review flow), Settings (visibility /
// status / collaborators / transfer, manager-only), Audit (privileged).
// All logic is reused from useInvoice(); this is the old home-page 3-step
// flow, restructured.
const props = defineProps<{
  campaignId: number;
  orgSlug: string | null;
}>();

const { t } = useI18n();
const route = useRoute();
const inv = useInvoice();
const { user } = useAuth();
const { organizations, refresh: refreshOrgs } = useOrgs();

const loading = ref(true);
const notFound = ref(false);
// 'items' (reimbursement items, the default) vs 'files' (flat invoice list).
// Legacy ?tab=invoices links map to files.
const tab = ref<"items" | "files" | "settings" | "audit">(
  (route.query.tab as string) === "settings"
    ? "settings"
    : (route.query.tab as string) === "audit"
      ? "audit"
      : (route.query.tab as string) === "files" ||
          (route.query.tab as string) === "invoices"
        ? "files"
        : "items",
);

const orgName = computed(
  () =>
    organizations.value.find((o) => o.slug === props.orgSlug)?.name ??
    props.orgSlug,
);

onMounted(async () => {
  void refreshOrgs();
  loading.value = true;
  try {
    await inv.resume(props.campaignId);
    myChannelIds.value = inv.myChannelIds.value;
  } catch {
    notFound.value = true;
    myChannelIds.value = inv.myChannelIds.value;
  } finally {
    loading.value = false;
  }
  void loadChannels();
  void loadItems();
  // when recognition finishes, the item proposal is ready to be shown
  const offIdle = inv.onRecognitionIdle(() => {
    void loadItems();
    if (matchOpen.value) void loadProposal();
    else if (matchAfterIdle && tab.value === "items") {
      matchAfterIdle = false;
      void openMatch();
    }
  });
  onUnmounted(() => {
    offIdle();
    inv.stopPolling();
  });
});

// ---------- upload ----------
const selectedFiles = ref<File[]>([]);
const fileInput = ref<HTMLInputElement | null>(null);
const dragOver = ref(false);
const uploading = ref(false);

function pickFiles(list: FileList | null) {
  if (!list) return;
  selectedFiles.value = pickUploads(list);
}
function onDrop(e: DragEvent) {
  dragOver.value = false;
  pickFiles(e.dataTransfer?.files ?? null);
}
async function startUpload() {
  if (selectedFiles.value.length === 0) return;
  uploading.value = true;
  try {
    await inv.upload(selectedFiles.value);
    selectedFiles.value = [];
  } catch (e) {
    toast.error(t("home.step2.uploadFailed") + (e as Error).message);
  } finally {
    uploading.value = false;
  }
}
async function resetUpload() {
  if (!confirm(t("home.step2.resetConfirm"))) return;
  await inv.clearAll();
  selectedFiles.value = [];
}

// ---------- channels ----------
interface ChannelInfo {
  id: number;
  name: string;
  reviewers: { userId: string; name: string; email: string }[];
}
const channels = ref<ChannelInfo[]>([]);
const myChannelIds = ref<number[]>([]);
const channelNameInput = ref("");
const channelBusy = ref(false);
const channelReviewerEmail = ref<Record<number, string>>({});

async function loadChannels() {
  try {
    const data = await $fetch<ChannelsResponse>(
      `/api/campaigns/${props.campaignId}/channels`,
    );
    channels.value = data.channels;
  } catch {
    channels.value = [];
  }
}
const channelName = (gid: number | null): string | null =>
  gid == null ? null : (channels.value.find((g) => g.id === gid)?.name ?? null);

async function createChannel() {
  const n = channelNameInput.value.trim();
  if (!n) return;
  channelBusy.value = true;
  try {
    await $fetch(`/api/campaigns/${props.campaignId}/channels`, {
      method: "POST",
      body: { name: n },
    });
    channelNameInput.value = "";
    await loadChannels();
  } catch (e) {
    toast.error((e as Error).message);
  } finally {
    channelBusy.value = false;
  }
}
async function deleteChannel(id: number) {
  try {
    await $fetch(`/api/campaigns/${props.campaignId}/channels/${id}`, {
      method: "DELETE",
    });
    await loadChannels();
    await inv.refresh();
  } catch (e) {
    toast.error((e as Error).message);
  }
}
async function addChannelReviewer(gid: number) {
  const email = (channelReviewerEmail.value[gid] ?? "").trim();
  if (!email) return;
  try {
    await $fetch(
      `/api/campaigns/${props.campaignId}/channels/${gid}/reviewers`,
      {
        method: "POST",
        body: { email },
      },
    );
    channelReviewerEmail.value[gid] = "";
    await loadChannels();
    toast.success(t("home.channels.reviewerAdded"));
  } catch (e) {
    toast.error((e as Error).message);
  }
}
async function removeChannelReviewer(gid: number, userId: string) {
  try {
    await $fetch(
      `/api/campaigns/${props.campaignId}/channels/${gid}/reviewers/${userId}`,
      { method: "DELETE" },
    );
    await loadChannels();
  } catch (e) {
    toast.error((e as Error).message);
  }
}
async function setInvoiceChannel(iid: number, gid: number | null) {
  try {
    await $fetch(`/api/campaigns/${props.campaignId}/invoices/channel`, {
      method: "POST",
      body: { invoiceIds: [iid], channelId: gid },
    });
    await inv.refresh();
  } catch (e) {
    toast.error((e as Error).message);
  }
}

// ---------- reimbursement items (报销条目) ----------
// Items live here (not inside CampaignItems.vue) so the files-tab row selects
// and the items tab share one source of truth.
const items = ref<ItemPublic[]>([]);
async function loadItems() {
  try {
    const res = await $fetch<ItemsResponse>(
      `/api/campaigns/${props.campaignId}/items`,
    );
    items.value = res.items;
  } catch {
    items.value = [];
  }
}
function itemName(itemId: number | null): string {
  return itemId == null
    ? ""
    : (items.value.find((x) => x.id === itemId)?.name ?? "");
}
async function refreshItemsAndInvoices() {
  await Promise.all([loadItems(), inv.refresh()]);
}
async function createItem(payload: ItemCreateBody) {
  try {
    await $fetch(`/api/campaigns/${props.campaignId}/items`, {
      method: "POST",
      body: payload,
    });
    await refreshItemsAndInvoices();
  } catch (e) {
    toast.error((e as Error).message);
  }
}
async function updateItem(itemId: number, payload: ItemUpdateBody) {
  try {
    await $fetch(`/api/campaigns/${props.campaignId}/items/${itemId}`, {
      method: "PUT",
      body: payload,
    });
    await loadItems();
  } catch (e) {
    toast.error((e as Error).message);
  }
}
async function removeItem(itemId: number) {
  try {
    await $fetch(`/api/campaigns/${props.campaignId}/items/${itemId}`, {
      method: "DELETE",
    });
    await refreshItemsAndInvoices();
  } catch (e) {
    toast.error((e as Error).message);
  }
}
// ---------- item matching: the server proposes, the user confirms ----------
// Nothing creates items on its own. Once the uploaded files are recognised
// the Items tab shows how many wait to be sorted; "去匹配" (or the upload
// itself, when it was started from the Items tab) opens the review view.
const matchOpen = ref(false);
const proposal = ref<ItemProposalResponse | null>(null);
const matchBusy = ref(false);
let matchAfterIdle = false;
async function loadProposal() {
  try {
    proposal.value = await $fetch<ItemProposalResponse>(
      `/api/campaigns/${props.campaignId}/items/proposal`,
    );
  } catch (e) {
    toast.error((e as Error).message);
  }
}
async function openMatch() {
  await loadProposal();
  if (proposal.value) matchOpen.value = true;
}
async function onItemsUpload(files: File[]) {
  uploading.value = true;
  try {
    await inv.upload(files);
    matchAfterIdle = true;
  } catch (e) {
    toast.error(t("home.step2.uploadFailed") + (e as Error).message);
  } finally {
    uploading.value = false;
  }
}
async function confirmMatch(body: ItemConfirmBody) {
  matchBusy.value = true;
  try {
    await $fetch(`/api/campaigns/${props.campaignId}/items/confirm`, {
      method: "POST",
      body,
    });
    toast.success(t("campaign.match.done"));
    matchOpen.value = false;
    await refreshItemsAndInvoices();
  } catch (e) {
    toast.error((e as Error).message);
  } finally {
    matchBusy.value = false;
  }
}
async function setInvoiceItem(invoiceIds: number[], itemId: number | null) {
  try {
    await $fetch(`/api/campaigns/${props.campaignId}/invoices/item`, {
      method: "POST",
      body: { invoiceIds, itemId },
    });
    await refreshItemsAndInvoices();
  } catch (e) {
    toast.error((e as Error).message);
  }
}

// ---------- results ----------
/** True for a file that has something to show: a PDF or an image. */
function previewableFile(i: InvoicePublic): boolean {
  return i.fileType === "pdf" || i.fileType === "image";
}
/** The file shown in the full-size preview (FilePreview); null = closed. */
const previewId = ref<number | null>(null);
/** The files the preview pages through, in table order. */
const previewable = computed(() => filesShown.value.filter(previewableFile));

// Hovering a file name shows the file beside it after a short pause, so
// running the pointer down the list does not load every row.
const peek = ref<{ id: number; left: number; top: number } | null>(null);
const PEEK = { w: 416, h: 560 };
let peekTimer: ReturnType<typeof setTimeout> | null = null;
function peekAt(e: MouseEvent, i: InvoicePublic) {
  peekClear();
  if (!previewableFile(i)) return;
  peekTimer = setTimeout(() => {
    // under the cell, kept inside the window
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    peek.value = {
      id: i.id,
      left: Math.max(8, Math.min(r.left, window.innerWidth - PEEK.w - 16)),
      top: Math.max(
        8,
        Math.min(r.bottom + 6, window.innerHeight - PEEK.h - 16),
      ),
    };
  }, 300);
}
function peekClear() {
  if (peekTimer) clearTimeout(peekTimer);
  peekTimer = null;
  peek.value = null;
}
onMounted(() => window.addEventListener("scroll", peekClear, true));
onUnmounted(() => window.removeEventListener("scroll", peekClear, true));
function fmtAmount(i: InvoicePublic): string {
  const amt = i.manualAmount ?? i.extractedAmount;
  return amt != null ? `¥${amt.toFixed(2)}` : t("common.dash");
}
/** Table footer total: sum of the QUALIFIED rows currently shown. Deliberately
 *  NOT `inv.totalAmount` — that follows the review flow (submit → approved),
 *  which reads ¥0 on campaigns whose invoices never entered the flow. */
const qualifiedTotal = computed(() => {
  let sum = 0;
  for (const i of filesShown.value) {
    if (i.status !== "qualified") continue;
    const amt = i.manualAmount ?? i.extractedAmount;
    if (amt != null) sum += amt;
  }
  return Math.round(sum * 100) / 100;
});
function isManual(i: InvoicePublic): boolean {
  // manual_amount now OVERRIDES the extracted value (amount edit), so the
  // 手工 tag marks any override — not only fills for missing OCR values
  return i.manualAmount != null;
}
const STATUS_CLS: Record<string, string> = {
  qualified: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
  review: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  unqualified: "bg-rose-500/15 text-rose-700 dark:text-rose-400",
  pending: "bg-muted text-muted-foreground",
  processing: "bg-muted text-muted-foreground",
  error: "bg-rose-500/15 text-rose-700 dark:text-rose-400",
};
function statusCls(s: string): string {
  return STATUS_CLS[s] ?? "bg-muted text-muted-foreground";
}
function statusLabel(s: string): string {
  switch (s) {
    case "qualified":
      return t("home.status.qualified");
    case "manual":
      return t("home.status.manual");
    case "unqualified":
      return t("home.status.unqualified");
    case "pending":
      return t("home.status.pending");
    case "processing":
      return t("home.status.processing");
    default:
      return t("home.status.error");
  }
}
const FILTERS = [
  { key: "all", labelKey: "home.filters.all" },
  { key: "qualified", labelKey: "home.filters.qualified" },
  { key: "manual", labelKey: "home.filters.manual" },
  { key: "unqualified", labelKey: "home.filters.unqualified" },
] as const;

// ---------- submit/approve flow ----------
const TERMINAL = new Set(["qualified", "manual", "unqualified"]);
const submitFlow = computed(() => inv.flow.value === "submit");
const canReview = computed(() => !!inv.rights.value?.canReview);
const canExport = computed(
  () => !!inv.rights.value?.canExport || !!inv.rights.value?.legacy,
);
const canManage = computed(() => !!inv.rights.value?.canManage);
const canUpload = computed(() => !!inv.rights.value?.canUpload);

const RSTATE_CLS: Record<string, string> = {
  draft: "bg-muted text-muted-foreground",
  submitted: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  approved: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
  rejected: "bg-rose-500/15 text-rose-700 dark:text-rose-400",
};
function rstateCls(s: string): string {
  return RSTATE_CLS[s] ?? "bg-muted text-muted-foreground";
}
function rstateLabel(s: string): string {
  switch (s) {
    case "draft":
      return t("home.reviewState.draft");
    case "submitted":
      return t("home.reviewState.submitted");
    case "approved":
      return t("home.reviewState.approved");
    default:
      return t("home.reviewState.rejected");
  }
}
function isMine(i: InvoicePublic): boolean {
  return inv.scopedToMe.value || i.uploaderId === user.value?.id;
}
function submittable(i: InvoicePublic): boolean {
  return (
    submitFlow.value &&
    isMine(i) &&
    i.reviewState === "draft" &&
    TERMINAL.has(i.status)
  );
}
const isChannelReviewer = computed(() => !!inv.rights.value?.channelReviewer);
function inMyChannel(i: InvoicePublic): boolean {
  return i.channelId != null && myChannelIds.value.includes(i.channelId);
}
function reviewable(i: InvoicePublic): boolean {
  const mayReview =
    canReview.value || (isChannelReviewer.value && inMyChannel(i));
  if (!mayReview) return false;
  if (submitFlow.value) return i.reviewState === "submitted";
  return i.status === "manual";
}
const submittableCount = computed(
  () => inv.invoices.value.filter(submittable).length,
);
async function doSubmit(i: InvoicePublic) {
  try {
    await inv.submitInvoice(i.id);
    toast.success(t("home.action.submittedToast"));
  } catch (e) {
    toast.error((e as Error).message);
  }
}
async function doSubmitAll() {
  try {
    const n = await inv.submitAll();
    toast.success(t("home.action.submittedAllToast", { n }));
  } catch (e) {
    toast.error((e as Error).message);
  }
}
/** Delete one uploaded file — managers/reviewers any, others only their own
 * (the server re-checks; this gates the button). */
function canDeleteFile(i: InvoicePublic): boolean {
  return canManage.value || canReview.value || i.uploaderId === user.value?.id;
}
/** Manual amount override (OCR misreads) — empty input reverts to the
 *  extracted value. Same permission gate as delete. */
async function onEditAmount(i: InvoicePublic) {
  const cur = i.manualAmount ?? i.extractedAmount;
  const v = prompt(
    t("home.action.amountPrompt", { name: i.filename }),
    cur != null ? String(cur) : "",
  );
  if (v === null) return;
  const trimmed = v.trim();
  const amount =
    trimmed === "" || Number.isNaN(Number(trimmed)) ? null : Number(trimmed);
  if (trimmed !== "" && amount == null) {
    toast.error(t("home.action.amountInvalid"));
    return;
  }
  try {
    await $fetch(`/api/campaigns/${props.campaignId}/invoices/${i.id}/amount`, {
      method: "PUT",
      body: { amount },
    });
    await inv.refresh();
    void loadItems(); // rollups/totals follow the override
  } catch (e) {
    toast.error((e as Error).message);
  }
}
async function onDeleteInvoice(i: InvoicePublic) {
  if (!confirm(t("home.action.deleteConfirm", { name: i.filename }))) return;
  try {
    await inv.removeOne(i.id);
    toast.success(t("home.action.deletedToast"));
    // item rollups (attachment counts / totals) may have changed
    void loadItems();
  } catch (e) {
    toast.error((e as Error).message);
  }
}

// ---------- review modal ----------
const reviewModal = ref(false);
const reviewTarget = ref<InvoicePublic | null>(null);
const manualAmountInput = ref<string>("");
function openReview(i: InvoicePublic) {
  reviewTarget.value = i;
  manualAmountInput.value =
    i.manualAmount != null ? String(i.manualAmount) : "";
  reviewModal.value = true;
}
async function submitReview(decision: "qualified" | "unqualified") {
  const tg = reviewTarget.value;
  if (!tg) return;
  let manual: number | undefined;
  if (tg.extractedAmount == null) {
    const v = manualAmountInput.value.trim();
    if (decision === "qualified" && v === "") {
      toast.error(t("home.reviewModal.needAmount"));
      return;
    }
    if (v) {
      const n = Number(v);
      if (Number.isNaN(n) || n < 0) {
        toast.error(t("home.reviewModal.badAmount"));
        return;
      }
      manual = n;
    }
  }
  try {
    await inv.review(tg.id, decision, manual);
    reviewModal.value = false;
    toast.success(
      decision === "qualified"
        ? t("home.reviewModal.qualifiedToast")
        : t("home.reviewModal.unqualifiedToast"),
    );
  } catch (e) {
    toast.error((e as Error).message);
  }
}

// ---------- URL-driven view filters (?channel= / ?payer= / ?filter= / ?q=) ----------
// Filter state lives in the URL: deep links / reloads restore the view, and
// the export below reads exactly what the user is looking at. The files tab
// (status chips + search) and both tabs' channel scope share ?channel=.
const router = useRouter();
function syncQuery(patch: Record<string, string | undefined>) {
  void router.replace({ query: { ...route.query, ...patch } });
}
const channelFilter = computed<number | "all">({
  get: () => {
    const g = Number(route.query.channel);
    return channels.value.some((x) => x.id === g) ? g : "all";
  },
  set: (v) => syncQuery({ channel: v === "all" ? undefined : String(v) }),
});
const payerFilter = computed<string | "all">({
  get: () =>
    typeof route.query.payer === "string" && route.query.payer
      ? route.query.payer
      : "all",
  set: (v) => syncQuery({ payer: v === "all" ? undefined : v }),
});
// Files-tab status + search hydrate from the URL on load and write back on
// change (search debounced — one replace per pause, not per keystroke).
inv.filter.value = FILTERS.some((f) => f.key === route.query.filter)
  ? (route.query.filter as (typeof FILTERS)[number]["key"])
  : "all";
inv.search.value = typeof route.query.q === "string" ? route.query.q : "";
watch(inv.filter, (v) => syncQuery({ filter: v === "all" ? undefined : v }));
let qTimer: ReturnType<typeof setTimeout> | null = null;
watch(inv.search, (v) => {
  if (qTimer) clearTimeout(qTimer);
  qTimer = setTimeout(() => syncQuery({ q: v.trim() || undefined }), 350);
});
watch(
  () => [route.query.filter, route.query.q],
  ([f, s]) => {
    const k = FILTERS.some((x) => x.key === f)
      ? (f as (typeof FILTERS)[number]["key"])
      : "all";
    if (inv.filter.value !== k) inv.filter.value = k;
    const text = typeof s === "string" ? s : "";
    if (inv.search.value !== text) inv.search.value = text;
  },
);

/** A file's effective channel: its item's channel when attached, else its own
 *  channelId — mirrors the export's channel scoping. */
function channelOfInvoice(i: InvoicePublic): number | null {
  return items.value.find((it) => it.id === i.itemId)?.channelId ?? i.channelId;
}
const filesShown = computed(() =>
  channelFilter.value === "all"
    ? inv.filtered.value
    : inv.filtered.value.filter(
        (i) => channelOfInvoice(i) === channelFilter.value,
      ),
);

// ---------- export ----------
const exportOpen = ref(false);
function doExport(fmt: "csv" | "xlsx" | "zip" | "claim" | "form" | "package") {
  exportOpen.value = false;
  const p = new URLSearchParams({ format: fmt });
  if (channelFilter.value !== "all")
    p.set("channelId", String(channelFilter.value));
  // File-list exports ship exactly the rows the files tab shows; the claim
  // formats take the channel scope only (rows are item-based).
  if (["csv", "xlsx", "zip"].includes(fmt)) {
    if (inv.filter.value !== "all") p.set("status", inv.filter.value);
    const q = inv.search.value.trim();
    if (q) p.set("q", q);
  }
  window.open(`/api/campaigns/${props.campaignId}/export?${p}`, "_blank");
}

// ---------- email report modal ----------
const reportModal = ref(false);
const reportTo = ref("");
const sendingReport = ref(false);
async function sendReport() {
  if (!reportTo.value.trim()) {
    toast.error(t("home.reportModal.needTo"));
    return;
  }
  sendingReport.value = true;
  try {
    const r = await inv.emailReport(reportTo.value.trim());
    if (!r) return;
    toast.success(
      t("home.reportModal.sent", { total: r.total.toFixed(2), count: r.count }),
    );
    reportModal.value = false;
  } catch (e) {
    toast.error(t("home.reportModal.failed") + (e as Error).message);
  } finally {
    sendingReport.value = false;
  }
}

// ---------- settings tab ----------
// Sections are URL-driven (?section=, org-settings style): deep links work
// and dirty switches flow through the leave-guard's onBeforeRouteUpdate.
type SettingsSection =
  "general" | "channels" | "collab" | "transfer" | "danger";
const SETTINGS_SECTIONS: SettingsSection[] = [
  "general",
  "channels",
  "collab",
  "transfer",
  "danger",
];
const setSection = computed<SettingsSection>(() =>
  SETTINGS_SECTIONS.includes(String(route.query.section) as SettingsSection)
    ? (route.query.section as SettingsSection)
    : "general",
);
const secUrl = (key: string) => ({
  path: route.path,
  query: { ...route.query, tab: "settings", section: key },
});
const settingsSections = computed(() => [
  { key: "general", label: t("orgs.settings.general"), to: secUrl("general") },
  { key: "channels", label: t("home.channels.title"), to: secUrl("channels") },
  { key: "collab", label: t("home.collab.title"), to: secUrl("collab") },
  { key: "transfer", label: t("home.transfer.title"), to: secUrl("transfer") },
  { key: "danger", label: t("orgs.danger.title"), to: secUrl("danger") },
]);

// ---------- danger: delete the campaign ----------
// The name has to be typed before the button enables; the server checks it
// again, so a stale tab cannot delete a campaign that was renamed.
const deleteConfirm = ref("");
const deleting = ref(false);
const canDelete = computed(
  () =>
    deleteConfirm.value.trim().toLowerCase() ===
    inv.name.value.trim().toLowerCase(),
);
async function onDeleteCampaign() {
  if (!canDelete.value || deleting.value) return;
  deleting.value = true;
  try {
    await $fetch(`/api/campaigns/${props.campaignId}`, {
      method: "DELETE",
      body: { confirm: deleteConfirm.value },
    });
    // nothing is left to save, so leave without the unsaved-changes prompt
    sdOrig.value = sdSnapshot();
    await navigateTo(
      inv.organizationId.value ? `/orgs/${props.orgSlug}` : "/",
      { replace: true },
    );
  } catch (e) {
    toast.error((e as Error).message);
    deleting.value = false;
  }
}
const setVisibility = ref<"public" | "internal" | "private">("internal");
const setSearchable = ref(false);
const setStatus = ref<"active" | "closed" | "archived">("active");
const setSaving = ref(false);
const collaborators = ref<{ userId: string; name: string; email: string }[]>(
  [],
);
const collabEmail = ref("");
const collabBusy = ref(false);
const transferOrgId = ref("");
const transferBusy = ref(false);
const otherOrgs = computed(() =>
  organizations.value.filter((o) => o.id !== inv.organizationId.value),
);

/**
 * Seed the general settings form from the server, once. It must not run
 * again while the page is open: re-seeding would silently throw away edits
 * that have not been saved yet.
 */
let settingsSeeded = false;
async function seedSettings() {
  if (settingsSeeded) return;
  settingsSeeded = true;
  try {
    const data = await $fetch<CampaignDetailResponse>(
      `/api/campaigns/${props.campaignId}`,
    );
    setVisibility.value = data.visibility;
    setStatus.value = data.status;
    setSearchable.value = !!data.searchable;
    setName.value = data.name ?? inv.name.value;
    rosterDraft.value = rosterFromJson(data.participants);
  } catch {
    // keep defaults
  }
  sdOrig.value = sdSnapshot();
}
/** Refresh the collaborators list only — the general form is left alone. */
async function loadCollaborators() {
  try {
    const data = await $fetch<CollaboratorsResponse>(
      `/api/campaigns/${props.campaignId}/collaborators`,
    );
    collaborators.value = data.collaborators;
  } catch {
    collaborators.value = [];
  }
}
// ---------- settings general: unsaved-changes machinery ----------
/** Baseline of the staged general form (server state at last load/save). */
const setName = ref("");
// participant roster, edited as CSV lines "English name, name, student ID"
const rosterDraft = ref("");
const rosterFromJson = (j?: string) =>
  (JSON.parse(j || "[]") as { en?: string; zh?: string; id?: string }[])
    .map((r) => [r.en ?? "", r.zh ?? "", r.id ?? ""].join(","))
    .join("\n") ?? "";
const rosterToJson = () =>
  JSON.stringify(
    rosterDraft.value
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => {
        const [en = "", zh = "", id = ""] = l.split(",").map((x) => x.trim());
        return { en, zh, id };
      }),
  );
const sdOrig = ref<{
  v: string;
  s: string;
  q: boolean;
  n: string;
  r: string;
} | null>(null);
function sdSnapshot() {
  return {
    n: setName.value,
    r: rosterDraft.value,
    v: setVisibility.value,
    s: setStatus.value,
    q: setSearchable.value,
  };
}
const sdDirty = computed(
  () =>
    !!sdOrig.value &&
    JSON.stringify(sdSnapshot()) !== JSON.stringify(sdOrig.value),
);
const sdSavedFlash = ref(false);
function discardSettings() {
  if (!sdOrig.value) return;
  setName.value = sdOrig.value.n;
  rosterDraft.value = sdOrig.value.r;
  setVisibility.value = sdOrig.value.v as typeof setVisibility.value;
  setStatus.value = sdOrig.value.s as typeof setStatus.value;
  setSearchable.value = sdOrig.value.q;
}
const { confirmLeave: sdConfirmLeave, proceed: sdProceed } =
  useUnsavedLeaveGuard(sdDirty, setSaving);
// Leaving the settings TAB is not a route change (tabs are component state),
// so the router guard can't cover it — intercept tab clicks the same way and
// route them through the same dialog. Settings SUB-sections are ?section=
// NuxtLinks, so dirty switches go through the route-update guard instead.
const confirmTabLeave = ref(false);
const pendingLeave = ref<{
  kind: "tab";
  key: "items" | "files" | "settings" | "audit";
} | null>(null);
function leaveBlocked(): boolean {
  if (tab.value !== "settings" || !sdDirty.value || setSaving.value)
    return false;
  confirmTabLeave.value = true;
  return true;
}
function switchTab(key: "items" | "files" | "settings" | "audit") {
  if (key === tab.value) return;
  const stash = pendingLeave.value;
  pendingLeave.value = { kind: "tab", key };
  if (leaveBlocked()) return;
  pendingLeave.value = stash;
  tab.value = key;
}
function performPendingLeave() {
  const p = pendingLeave.value;
  pendingLeave.value = null;
  confirmTabLeave.value = false;
  if (p?.kind === "tab") tab.value = p.key;
  else sdProceed();
}
async function onLeaveDialogSave() {
  await saveSettings();
  if (sdDirty.value) return; // save failed — stay put
  performPendingLeave();
}

async function saveSettings() {
  setSaving.value = true;
  try {
    await $fetch(`/api/campaigns/${props.campaignId}`, {
      method: "PUT",
      body: {
        ...(setName.value.trim() ? { name: setName.value.trim() } : {}),
        participants: rosterToJson(),
        visibility: setVisibility.value,
        searchable: setVisibility.value === "public" && setSearchable.value,
        status: setStatus.value,
      },
    });
    // searchable is stored off while the campaign is not public; keep the
    // form showing what was stored, not a tick the server never received
    setSearchable.value =
      setVisibility.value === "public" && setSearchable.value;
    sdOrig.value = sdSnapshot();
    sdSavedFlash.value = true;
    setTimeout(() => (sdSavedFlash.value = false), 2000);
    toast.success(t("campaign.settingsSaved"));
    await inv.refresh();
  } catch (e) {
    toast.error((e as Error).message);
  } finally {
    setSaving.value = false;
  }
}
async function addCollaborator() {
  if (!collabEmail.value.trim()) return;
  collabBusy.value = true;
  try {
    await $fetch(`/api/campaigns/${props.campaignId}/collaborators`, {
      method: "POST",
      body: { email: collabEmail.value.trim() },
    });
    collabEmail.value = "";
    toast.success(t("home.collab.added"));
    await loadCollaborators();
  } catch (e) {
    toast.error((e as Error).message);
  } finally {
    collabBusy.value = false;
  }
}
async function removeCollaborator(userId: string) {
  try {
    await $fetch(`/api/campaigns/${props.campaignId}/collaborators/${userId}`, {
      method: "DELETE",
    });
    await loadCollaborators();
  } catch (e) {
    toast.error((e as Error).message);
  }
}
async function initiateTransfer() {
  if (!transferOrgId.value) return;
  transferBusy.value = true;
  try {
    await $fetch(`/api/campaigns/${props.campaignId}/transfer`, {
      method: "POST",
      body: { target_org_id: transferOrgId.value },
    });
    toast.success(t("home.transfer.sent"));
    transferOrgId.value = "";
  } catch (e) {
    toast.error((e as Error).message);
  } finally {
    transferBusy.value = false;
  }
}
watch(
  tab,
  (v) => {
    if (v === "settings") {
      void seedSettings();
      void loadCollaborators();
    }
    if (v === "audit") void loadAudit();
  },
  // immediate: landing directly on ?tab=settings initialises tab without a
  // change, so the lazy load (and its staging baseline) never ran.
  { immediate: true },
);

// ---------- audit tab ----------
const auditLogs = ref<
  {
    id: number;
    action: string;
    target: string;
    actorName: string;
    createdAt: string;
  }[]
>([]);
const auditLoading = ref(false);
async function loadAudit() {
  auditLoading.value = true;
  try {
    const data = await $fetch<AuditResponse>("/api/audit", {
      query: { campaignId: props.campaignId },
    });
    auditLogs.value = data.logs;
  } catch {
    auditLogs.value = [];
  } finally {
    auditLoading.value = false;
  }
}
</script>

<template>
  <div v-if="notFound" class="py-16 text-center text-sm text-muted-foreground">
    {{ t("campaign.notFound") }}
    <NuxtLink to="/" class="ml-1 underline">{{ t("settings.back") }}</NuxtLink>
  </div>
  <div
    v-else-if="loading"
    class="py-16 text-center text-sm text-muted-foreground"
  >
    {{ t("settings.loading") }}
  </div>
  <div v-else class="flex flex-1 flex-col gap-6">
    <!-- repo-style header -->
    <div class="border-b pb-4">
      <div class="flex flex-wrap items-start gap-3">
        <Icon
          spec="FolderOpen"
          :size="20"
          class="mt-1 shrink-0 text-muted-foreground"
        />
        <div class="min-w-0 flex-1">
          <nav
            class="flex flex-wrap items-center gap-1 text-lg"
            aria-label="breadcrumb"
          >
            <NuxtLink
              v-if="orgSlug"
              :to="`/orgs/${orgSlug}`"
              class="font-semibold hover:text-primary"
              >{{ orgName }}</NuxtLink
            >
            <span v-if="orgSlug" class="text-muted-foreground">/</span>
            <h1 class="truncate font-semibold">{{ inv.name.value }}</h1>
          </nav>
          <div class="mt-1.5 flex flex-wrap items-center gap-2 text-xs">
            <span
              class="rounded-full border px-2 py-px text-muted-foreground"
              >{{ t(`home.settings.vis.${inv.visibility.value}`) }}</span
            >
            <span
              class="rounded-full border px-2 py-px text-muted-foreground"
              >{{ t(`home.settings.st.${inv.status.value}`) }}</span
            >
            <span
              v-if="inv.rights.value?.legacy"
              class="rounded-full border border-amber-500/40 px-2 py-px text-amber-700 dark:text-amber-400"
              >{{ t("orgs.migration.badge") }}</span
            >
            <span class="text-muted-foreground">
              {{
                t("home.step3.subTitleLabel", {
                  title: inv.expectedTitle.value,
                  tax: inv.expectedTaxId.value || t("common.dash"),
                })
              }}
            </span>
          </div>
        </div>
        <div class="flex shrink-0 gap-2">
          <div v-if="canExport" class="relative">
            <div
              v-if="exportOpen"
              class="fixed inset-0 z-10"
              @click="exportOpen = false"
            />
            <Button
              variant="outline"
              size="sm"
              @click="exportOpen = !exportOpen"
            >
              <Icon spec="Download" :size="14" />
              {{ t("home.export.button") }}
              <Icon spec="ChevronDown" :size="12" />
            </Button>
            <div
              v-if="exportOpen"
              class="absolute right-0 z-20 mt-1 flex w-48 flex-col overflow-hidden rounded-md border bg-popover shadow-md"
            >
              <button
                v-for="f in [
                  'csv',
                  'xlsx',
                  'zip',
                  'claim',
                  'form',
                  'package',
                ] as const"
                :key="f"
                type="button"
                class="px-3 py-2 text-left text-xs hover:bg-accent"
                @click="doExport(f)"
              >
                {{ t(`home.export.${f}`) }}
              </button>
            </div>
          </div>
          <Button
            v-if="canExport"
            variant="outline"
            size="sm"
            @click="reportModal = true"
          >
            <Icon spec="Send" :size="14" />
            {{ t("home.step3.sendReport") }}
          </Button>
        </div>
      </div>

      <!-- tabs -->
      <nav class="mt-3 flex gap-1">
        <button
          v-for="tb in [
            { key: 'items', label: t('campaign.tabs.items') },
            { key: 'files', label: t('campaign.tabs.files') },
            ...(canManage
              ? [{ key: 'settings', label: t('campaign.tabs.settings') }]
              : []),
            ...(canReview || canManage
              ? [{ key: 'audit', label: t('campaign.tabs.audit') }]
              : []),
          ]"
          :key="tb.key"
          type="button"
          class="rounded-t-md px-3 py-2 text-sm transition-colors"
          :class="
            tab === tb.key
              ? 'border-t-2 border-primary font-medium text-foreground'
              : 'border-t-2 border-transparent text-muted-foreground hover:bg-accent/50 hover:text-foreground'
          "
          @click="switchTab(tb.key as typeof tab)"
        >
          {{ tb.label }}
        </button>
      </nav>
    </div>

    <!-- ============ items tab (报销条目 — the default view) ============ -->
    <div v-if="tab === 'items'" class="flex flex-col gap-4">
      <!-- the review step replaces the list while it is open -->
      <ItemMatch
        v-if="matchOpen && proposal"
        :proposal="proposal"
        :existing-items="items"
        :invoices="inv.invoices.value"
        :busy="matchBusy"
        @confirm="confirmMatch"
        @close="matchOpen = false"
      />
      <CampaignItems
        v-else
        v-model:channel="channelFilter"
        v-model:payer="payerFilter"
        :items="items"
        :channels="channels"
        :invoices="inv.invoices.value"
        :can-manage="canManage"
        :can-upload="canUpload"
        :has-pending="inv.hasPending.value"
        :org-id="inv.organizationId.value"
        @upload="onItemsUpload"
        @match="openMatch"
        @create="createItem"
        @update="updateItem"
        @remove="removeItem"
        @attach="setInvoiceItem"
      />
    </div>

    <!-- ============ files tab (flat invoice list) ============ -->
    <div v-else-if="tab === 'files'" class="flex flex-col gap-4">
      <!-- upload dropzone -->
      <button
        v-if="canUpload"
        type="button"
        class="flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed p-8 text-center transition-colors hover:bg-accent/50"
        :class="dragOver ? 'border-primary bg-primary/5' : 'border-border'"
        @click="fileInput?.click()"
        @dragover.prevent="dragOver = true"
        @dragleave.prevent="dragOver = false"
        @drop.prevent="onDrop"
      >
        <Icon spec="FolderUp" :size="28" class="text-muted-foreground" />
        <span class="text-sm font-medium">{{ t("home.step2.drop") }}</span>
        <!-- eslint-disable-next-line vue/no-v-html -- {n} wraps the count in <b>; value is an integer, no injection risk -->
        <span
          class="text-xs text-muted-foreground"
          v-html="
            t('home.step2.selectedFiles', {
              n: `<b>${selectedFiles.length}</b>`,
            })
          "
        ></span>
        <input
          ref="fileInput"
          type="file"
          multiple
          webkitdirectory
          directory
          accept=".pdf,.jpg,.jpeg,.png,.webp,.bmp,.gif,.tif,.tiff,.xml,.ofd"
          class="hidden"
          @change="pickFiles(($event.target as HTMLInputElement).files)"
        />
      </button>
      <div v-if="canUpload" class="flex flex-wrap gap-2">
        <Button
          :disabled="selectedFiles.length === 0 || uploading"
          @click="startUpload"
        >
          <Icon spec="ScanLine" :size="16" />
          {{ uploading ? t("home.step2.uploading") : t("home.step2.start") }}
        </Button>
        <Button
          v-if="submitFlow && submittableCount > 0"
          variant="outline"
          @click="doSubmitAll"
        >
          <Icon spec="Send" :size="14" />
          {{ t("home.action.submitAll") }} ({{ submittableCount }})
        </Button>
        <Button variant="ghost" @click="resetUpload">{{
          t("home.step2.reset")
        }}</Button>
      </div>

      <!-- summary -->
      <div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div class="rounded-lg border bg-card p-3">
          <div class="text-xs text-muted-foreground">
            {{ t("home.step3.totalLabel") }}
          </div>
          <div class="text-lg font-bold text-primary">
            ¥{{ inv.totalAmount.value.toFixed(2) }}
          </div>
        </div>
        <div class="rounded-lg border bg-card p-3">
          <div class="text-xs text-muted-foreground">
            {{ t("home.status.qualified") }}
          </div>
          <div class="text-lg font-bold text-emerald-600">
            {{ inv.counts.value.qualified }}
          </div>
        </div>
        <div class="rounded-lg border bg-card p-3">
          <div class="text-xs text-muted-foreground">
            {{ t("home.status.manual") }}
          </div>
          <div class="text-lg font-bold text-amber-600">
            {{ inv.counts.value.review }}
          </div>
        </div>
        <div class="rounded-lg border bg-card p-3">
          <div class="text-xs text-muted-foreground">
            {{ t("home.status.unqualified") }}
          </div>
          <div class="text-lg font-bold text-rose-600">
            {{ inv.counts.value.unqualified }}
          </div>
        </div>
      </div>

      <!-- progress -->
      <div
        v-if="inv.hasPending.value"
        class="flex items-center gap-2 text-xs text-muted-foreground"
      >
        <Icon spec="LoaderCircle" :size="14" class="animate-spin" />
        {{
          t("home.step3.progress", {
            done: inv.doneCount.value,
            total: inv.invoices.value.length,
          })
        }}
      </div>

      <!-- filters + search -->
      <div class="flex flex-wrap items-center gap-2">
        <!-- channel chips: scope BOTH tabs and every export (?channel=) -->
        <template v-if="channels.length > 1">
          <button
            type="button"
            class="inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors"
            :class="
              channelFilter === 'all'
                ? 'border-primary bg-primary text-primary-foreground'
                : 'hover:bg-accent'
            "
            @click="channelFilter = 'all'"
          >
            {{ t("campaign.items.allChannels") }}
          </button>
          <button
            v-for="g in channels"
            :key="g.id"
            type="button"
            class="inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors"
            :class="
              channelFilter === g.id
                ? 'border-primary bg-primary text-primary-foreground'
                : 'hover:bg-accent'
            "
            @click="channelFilter = channelFilter === g.id ? 'all' : g.id"
          >
            {{ g.name }}
          </button>
          <span class="mx-1 h-4 w-px bg-border" />
        </template>
        <button
          v-for="f in FILTERS"
          :key="f.key"
          type="button"
          class="inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors"
          :class="
            inv.filter.value === f.key
              ? 'border-primary bg-primary text-primary-foreground'
              : 'hover:bg-accent'
          "
          @click="inv.filter.value = f.key"
        >
          {{ t(f.labelKey) }}
          <span class="opacity-70">{{ inv.counts.value[f.key] ?? 0 }}</span>
        </button>
        <div class="relative ml-auto">
          <Icon
            spec="Search"
            :size="14"
            class="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            v-model="inv.search.value"
            :placeholder="t('home.step3.searchPlaceholder')"
            class="h-8 w-48 pl-8 text-xs"
          />
        </div>
      </div>

      <!-- table -->
      <div class="overflow-x-auto rounded-lg border">
        <table class="w-full text-sm">
          <thead class="bg-muted/50 text-xs text-muted-foreground">
            <tr>
              <th class="px-3 py-2 text-left font-medium">
                {{ t("home.table.filename") }}
              </th>
              <th class="px-3 py-2 text-left font-medium">
                {{ t("home.table.type") }}
              </th>
              <th class="px-3 py-2 text-left font-medium">
                {{ t("home.table.title") }}
              </th>
              <th class="px-3 py-2 text-left font-medium">
                {{ t("home.table.taxId") }}
              </th>
              <th class="px-3 py-2 text-right font-medium">
                {{ t("home.table.amount") }}
              </th>
              <th class="px-3 py-2 text-left font-medium">
                {{ t("home.table.status") }}
              </th>
              <th class="px-3 py-2 text-left font-medium">
                {{ t("home.table.reason") }}
              </th>
              <th class="px-3 py-2 text-right font-medium">
                {{ t("home.table.action") }}
              </th>
            </tr>
          </thead>
          <tbody>
            <template v-if="filesShown.length">
              <template v-for="i in filesShown" :key="i.id">
                <tr class="border-t hover:bg-accent/40">
                  <!-- hover: a peek at the file; click: the full-size preview -->
                  <td
                    class="max-w-55 truncate px-3 py-2"
                    :title="i.filename"
                    @mouseenter="peekAt($event, i)"
                    @mouseleave="peekClear"
                    @click.stop="previewableFile(i) && (previewId = i.id)"
                  >
                    {{ i.filename }}
                    <select
                      v-if="canManage && channels.length"
                      class="ml-1 rounded border bg-background px-1 py-0.5 text-[11px]"
                      :value="i.channelId ?? ''"
                      @change.stop="
                        setInvoiceChannel(
                          i.id,
                          ($event.target as HTMLSelectElement).value
                            ? Number(($event.target as HTMLSelectElement).value)
                            : null,
                        )
                      "
                      @click.stop
                    >
                      <option value="">
                        {{ t("home.channels.noChannel") }}
                      </option>
                      <option v-for="g in channels" :key="g.id" :value="g.id">
                        {{ g.name }}
                      </option>
                    </select>
                    <span
                      v-else-if="channelName(i.channelId)"
                      class="ml-1 rounded-full border px-2 py-px text-[11px] text-muted-foreground"
                      >{{ channelName(i.channelId) }}</span
                    >
                    <!-- item attachment (报销条目) -->
                    <select
                      v-if="canManage && items.length"
                      class="ml-1 rounded border bg-background px-1 py-0.5 text-[11px]"
                      :value="i.itemId ?? ''"
                      @change.stop="
                        setInvoiceItem(
                          [i.id],
                          ($event.target as HTMLSelectElement).value
                            ? Number(($event.target as HTMLSelectElement).value)
                            : null,
                        )
                      "
                      @click.stop
                    >
                      <option value="">
                        {{ t("campaign.items.unattached") }}
                      </option>
                      <option v-for="it in items" :key="it.id" :value="it.id">
                        {{ it.name }}
                      </option>
                    </select>
                    <span
                      v-else-if="itemName(i.itemId)"
                      class="ml-1 rounded-full border px-2 py-px text-[11px] text-muted-foreground"
                      >{{ itemName(i.itemId) }}</span
                    >
                  </td>
                  <!-- what the file is: an invoice, or anything else
                       (receipt, quotation) — one colour each -->
                  <td class="px-3 py-2">
                    <span
                      class="rounded-full border px-2 py-px text-[11px]"
                      :class="
                        i.kind === 'invoice'
                          ? 'border-sky-500/40 text-sky-700 dark:text-sky-400'
                          : 'border-amber-500/40 text-amber-700 dark:text-amber-400'
                      "
                      >{{ t(`home.kind.${i.kind}`) }}</span
                    >
                  </td>
                  <td
                    class="max-w-40 truncate px-3 py-2 text-muted-foreground"
                    :title="
                      i.kind === 'receipt'
                        ? (i.extractedMerchant ?? '')
                        : (i.extractedTitle ?? '')
                    "
                  >
                    {{
                      i.kind === "receipt"
                        ? i.extractedMerchant || t("common.dash")
                        : i.extractedTitle || t("common.dash")
                    }}
                  </td>
                  <!-- TAX ID column is invoice-only — receipts (order
                       screenshots) and quotations never carry one, so their
                       cell stays blank instead of faking an order no. -->
                  <td class="px-3 py-2 font-mono text-xs text-muted-foreground">
                    {{
                      i.kind === "invoice"
                        ? i.extractedTaxId || t("common.dash")
                        : ""
                    }}
                  </td>
                  <td class="px-3 py-2 text-right tabular-nums">
                    {{ fmtAmount(i) }}
                    <button
                      v-if="canDeleteFile(i)"
                      type="button"
                      class="ml-0.5 text-muted-foreground/60 hover:text-foreground"
                      :title="t('home.action.editAmount')"
                      @click.stop="onEditAmount(i)"
                    >
                      <Icon spec="Pencil" :size="11" />
                    </button>
                    <span
                      v-if="isManual(i)"
                      class="text-[10px] text-muted-foreground"
                      >{{ t("home.step3.manualTag") }}</span
                    >
                  </td>
                  <td class="px-3 py-2">
                    <span
                      class="inline-flex rounded px-2 py-0.5 text-xs font-medium"
                      :class="statusCls(i.status)"
                      >{{ statusLabel(i.status) }}</span
                    >
                    <span
                      v-if="submitFlow"
                      class="ml-1 inline-flex rounded px-2 py-0.5 text-xs font-medium"
                      :class="rstateCls(i.reviewState)"
                      >{{ rstateLabel(i.reviewState) }}</span
                    >
                  </td>
                  <td
                    class="max-w-50 truncate px-3 py-2 text-xs text-muted-foreground"
                    :title="i.reason ?? ''"
                  >
                    {{ i.reason || t("common.dash") }}
                  </td>
                  <td class="px-3 py-2 text-right" @click.stop>
                    <Button
                      v-if="previewableFile(i)"
                      variant="ghost"
                      size="icon-sm"
                      class="ml-1"
                      :title="t('campaign.preview')"
                      @click="previewId = i.id"
                    >
                      <Icon spec="Eye" :size="14" />
                    </Button>
                    <Button
                      v-if="submittable(i)"
                      variant="outline"
                      size="sm"
                      @click="doSubmit(i)"
                    >
                      {{ t("home.action.submit") }}
                    </Button>
                    <Button
                      v-else-if="reviewable(i)"
                      variant="outline"
                      size="sm"
                      @click="openReview(i)"
                    >
                      {{ t("home.action.review") }}
                    </Button>
                    <span
                      v-else-if="i.status === 'error'"
                      class="text-xs text-rose-600"
                      >{{ t("home.action.failed") }}</span
                    >
                    <span v-else class="text-xs text-muted-foreground">{{
                      t("common.dash")
                    }}</span>
                    <Button
                      v-if="canDeleteFile(i)"
                      variant="ghost"
                      size="sm"
                      class="ml-1 text-red-600 hover:text-red-500 dark:text-red-400"
                      :title="t('home.action.delete')"
                      @click="onDeleteInvoice(i)"
                    >
                      <Icon spec="Trash2" :size="14" />
                    </Button>
                  </td>
                </tr>
              </template>
            </template>
            <tr v-else>
              <td
                colspan="7"
                class="px-3 py-10 text-center text-sm text-muted-foreground"
              >
                {{ t("home.step3.empty") }}
              </td>
            </tr>
          </tbody>
          <tfoot v-if="filesShown.length">
            <tr class="border-t bg-accent/30">
              <td colspan="4" class="px-3 py-2 text-sm font-medium">
                {{ t("home.table.total") }}
                <span class="ml-2 text-xs font-normal text-muted-foreground">{{
                  t("home.table.totalCount", {
                    n: filesShown.length,
                  })
                }}</span>
              </td>
              <td class="px-3 py-2 text-right font-mono text-sm font-semibold">
                ¥{{ qualifiedTotal.toFixed(2) }}
              </td>
              <td colspan="2" class="px-3 py-2 text-xs text-muted-foreground">
                {{ t("home.table.totalNote") }}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>

    <!-- ============ settings tab (SettingsShell, ?section= routed) ============ -->
    <div
      v-else-if="tab === 'settings' && canManage"
      class="flex flex-1 flex-col gap-6"
    >
      <UnsavedLeaveDialog
        :open="sdConfirmLeave || confirmTabLeave"
        :saving="setSaving"
        @stay="
          () => {
            sdConfirmLeave = false;
            confirmTabLeave = false;
          }
        "
        @discard="(discardSettings(), performPendingLeave())"
        @save="onLeaveDialogSave"
      />
      <SettingsShell
        :title="t('campaign.tabs.settings')"
        :active="setSection"
        :sections="settingsSections"
      >
        <div v-if="setSection === 'general'" class="flex flex-col gap-6">
          <div class="flex flex-col gap-1.5">
            <Label for="campaign-name">{{
              t("home.settings.nameLabel")
            }}</Label>
            <Input
              id="campaign-name"
              v-model="setName"
              :placeholder="t('home.step1.namePlaceholder')"
            />
          </div>
          <div class="flex flex-col gap-1.5">
            <Label for="campaign-roster">{{ t("home.settings.roster") }}</Label>
            <textarea
              id="campaign-roster"
              v-model="rosterDraft"
              rows="6"
              class="rounded-md border bg-background px-3 py-2 font-mono text-xs"
              :placeholder="t('home.settings.rosterPh')"
            />
            <p class="text-xs text-muted-foreground">
              {{ t("home.settings.rosterHint") }}
            </p>
          </div>
          <div class="flex flex-col gap-1.5">
            <Label>{{ t("home.settings.visibility") }}</Label>
            <div class="flex flex-wrap gap-2">
              <button
                v-for="v in ['public', 'internal', 'private'] as const"
                :key="v"
                type="button"
                class="rounded-md border px-3 py-1.5 text-xs font-medium transition-colors"
                :class="
                  setVisibility === v
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'hover:bg-accent'
                "
                @click="setVisibility = v"
              >
                {{ t(`home.settings.vis.${v}`) }}
              </button>
            </div>
            <p class="text-xs text-muted-foreground">
              {{ t(`home.settings.visDesc.${setVisibility}`) }}
            </p>
          </div>
          <label
            v-if="setVisibility === 'public'"
            class="flex items-center gap-2 text-sm"
          >
            <input
              v-model="setSearchable"
              type="checkbox"
              class="size-4 accent-(--color-primary)"
            />
            {{ t("home.settings.searchable") }}
          </label>
          <div class="flex flex-col gap-1.5">
            <Label>{{ t("home.settings.status") }}</Label>
            <div class="flex flex-wrap gap-2">
              <button
                v-for="s in ['active', 'closed', 'archived'] as const"
                :key="s"
                type="button"
                class="rounded-md border px-3 py-1.5 text-xs font-medium transition-colors"
                :class="
                  setStatus === s
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'hover:bg-accent'
                "
                @click="setStatus = s"
              >
                {{ t(`home.settings.st.${s}`) }}
              </button>
            </div>
            <p class="text-xs text-muted-foreground">
              {{ t(`home.settings.stDesc.${setStatus}`) }}
            </p>
          </div>
          <!-- Save affordance: sticky inside the content column — right of the
             nav divider, spanning this column's width, at its bottom. -->
          <SettingsSaveBar
            :dirty="sdDirty"
            :saving="setSaving"
            :saved="sdSavedFlash"
            @save="saveSettings"
            @discard="discardSettings"
          />
        </div>

        <!-- channels & reviewers -->
        <div v-else-if="setSection === 'channels'" class="flex flex-col gap-3">
          <h3 class="text-base font-semibold">
            {{ t("home.channels.title") }}
          </h3>
          <p class="text-sm text-muted-foreground">
            {{ t("home.channels.desc") }}
          </p>
          <div
            v-for="g in channels"
            :key="g.id"
            class="flex flex-col gap-2 rounded-lg border p-3"
          >
            <div class="flex items-center gap-2">
              <Icon
                spec="FolderGit2"
                :size="15"
                class="text-muted-foreground"
              />
              <span class="text-sm font-medium">{{ g.name }}</span>
              <Button
                variant="ghost"
                size="sm"
                class="ml-auto"
                @click="deleteChannel(g.id)"
              >
                {{ t("orgs.remove") }}
              </Button>
            </div>
            <div
              v-for="r in g.reviewers"
              :key="r.userId"
              class="flex items-center gap-2 rounded-md border bg-background px-3 py-1.5 text-sm"
            >
              <Icon spec="UserCheck" :size="14" class="text-muted-foreground" />
              <span class="font-medium">{{ r.name }}</span>
              <span class="text-xs text-muted-foreground">{{ r.email }}</span>
              <Button
                variant="ghost"
                size="sm"
                class="ml-auto"
                @click="removeChannelReviewer(g.id, r.userId)"
              >
                {{ t("orgs.remove") }}
              </Button>
            </div>
            <form class="flex gap-2" @submit.prevent="addChannelReviewer(g.id)">
              <Input
                v-model="channelReviewerEmail[g.id]"
                type="email"
                :placeholder="t('home.channels.reviewerPlaceholder')"
                class="flex-1"
              />
              <Button type="submit" variant="outline" size="sm">
                {{ t("home.channels.addReviewer") }}
              </Button>
            </form>
          </div>
          <p v-if="!channels.length" class="text-xs text-muted-foreground">
            {{ t("home.channels.none") }}
          </p>
          <form class="flex gap-2" @submit.prevent="createChannel">
            <Input
              v-model="channelNameInput"
              :placeholder="t('home.channels.namePlaceholder')"
              class="w-48"
            />
            <Button type="submit" variant="outline" :disabled="channelBusy">
              {{ t("home.channels.create") }}
            </Button>
          </form>
        </div>

        <!-- collaborators -->
        <div v-else-if="setSection === 'collab'" class="flex flex-col gap-2">
          <h3 class="text-sm font-medium">{{ t("home.collab.title") }}</h3>
          <div
            v-for="c in collaborators"
            :key="c.userId"
            class="flex items-center gap-2 rounded-md border px-3 py-2 text-sm"
          >
            <div class="min-w-0 flex-1">
              <div class="truncate font-medium">{{ c.name }}</div>
              <div class="truncate text-xs text-muted-foreground">
                {{ c.email }}
              </div>
            </div>
            <Button
              variant="ghost"
              size="sm"
              @click="removeCollaborator(c.userId)"
            >
              {{ t("home.collab.remove") }}
            </Button>
          </div>
          <p v-if="!collaborators.length" class="text-xs text-muted-foreground">
            {{ t("home.collab.none") }}
          </p>
          <form class="flex gap-2" @submit.prevent="addCollaborator">
            <Input
              v-model="collabEmail"
              type="email"
              :placeholder="t('home.collab.emailPlaceholder')"
              class="flex-1"
            />
            <Button type="submit" variant="outline" :disabled="collabBusy">
              {{ t("home.collab.add") }}
            </Button>
          </form>
        </div>

        <!-- transfer -->
        <div
          v-else-if="setSection === 'transfer' && inv.organizationId.value"
          class="flex flex-col gap-2"
        >
          <h3 class="text-sm font-medium">{{ t("home.transfer.title") }}</h3>
          <form
            v-if="otherOrgs.length"
            class="flex gap-2"
            @submit.prevent="initiateTransfer"
          >
            <select
              v-model="transferOrgId"
              class="h-9 flex-1 rounded-md border bg-background px-3 text-sm"
            >
              <option value="" disabled>{{ t("home.transfer.pick") }}</option>
              <option v-for="o in otherOrgs" :key="o.id" :value="o.id">
                {{ o.name }}
              </option>
            </select>
            <Button
              type="submit"
              variant="outline"
              :disabled="transferBusy || !transferOrgId"
            >
              {{ t("home.transfer.send") }}
            </Button>
          </form>
          <p v-else class="text-sm text-muted-foreground">
            {{ t("home.transfer.noTarget") }}
          </p>
          <p class="text-xs text-muted-foreground">
            {{ t("home.transfer.desc") }}
          </p>
        </div>
        <div v-else-if="setSection === 'transfer'">
          <p class="text-sm text-muted-foreground">
            {{ t("home.transfer.personalNone") }}
          </p>
        </div>

        <!-- danger: delete the campaign and everything in it -->
        <div
          v-else-if="setSection === 'danger'"
          class="flex max-w-xl flex-col gap-3 rounded-lg border border-destructive/40 p-4"
        >
          <h3 class="text-base font-semibold text-destructive">
            {{ t("campaign.delete.title") }}
          </h3>
          <p class="text-sm text-muted-foreground">
            {{ t("campaign.delete.desc", { n: inv.invoices.value.length }) }}
          </p>
          <label class="flex flex-col gap-1 text-xs">
            {{ t("campaign.delete.typeName", { name: inv.name.value }) }}
            <Input v-model="deleteConfirm" :placeholder="inv.name.value" />
          </label>
          <Button
            variant="destructive"
            size="sm"
            class="self-start"
            :disabled="!canDelete || deleting"
            @click="onDeleteCampaign"
          >
            {{ t("campaign.delete.button") }}
          </Button>
        </div>
      </SettingsShell>
    </div>

    <!-- ============ audit tab ============ -->
    <div v-else-if="tab === 'audit'" class="flex flex-col gap-1">
      <div
        v-if="auditLoading"
        class="py-8 text-center text-sm text-muted-foreground"
      >
        {{ t("settings.loading") }}
      </div>
      <div
        v-for="l in auditLogs"
        :key="l.id"
        class="flex flex-wrap items-baseline gap-x-2 border-b py-2 text-xs"
      >
        <span class="w-36 shrink-0 text-muted-foreground">{{
          new Date(l.createdAt).toLocaleString()
        }}</span>
        <span class="font-mono font-medium">{{ l.action }}</span>
        <span v-if="l.target" class="text-muted-foreground"
          >· {{ l.target }}</span
        >
        <span class="ml-auto text-muted-foreground">{{ l.actorName }}</span>
      </div>
      <p
        v-if="!auditLoading && !auditLogs.length"
        class="py-8 text-center text-sm text-muted-foreground"
      >
        {{ t("orgs.audit.empty") }}
      </p>
    </div>

    <!-- review modal -->
    <div
      v-if="reviewModal && reviewTarget"
      class="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      @click.self="reviewModal = false"
    >
      <Card class="w-full max-w-md">
        <CardHeader>
          <CardTitle>{{ t("home.reviewModal.title") }}</CardTitle>
          <CardDescription class="truncate">{{
            reviewTarget.filename
          }}</CardDescription>
        </CardHeader>
        <CardContent class="flex flex-col gap-3 text-sm">
          <div>
            <span class="text-muted-foreground">{{
              t("home.reviewModal.titleLabel")
            }}</span>
            {{ reviewTarget.extractedTitle || t("common.none") }}
          </div>
          <!-- TAX ID is invoice-only — receipts / quotations never carry one. -->
          <div v-if="reviewTarget.kind === 'invoice'">
            <span class="text-muted-foreground">{{
              t("home.reviewModal.taxLabel")
            }}</span>
            <span class="font-mono text-xs">{{
              reviewTarget.extractedTaxId || t("common.none")
            }}</span>
          </div>
          <div>
            <span class="text-muted-foreground">{{
              t("home.reviewModal.amountLabel")
            }}</span>
            {{
              reviewTarget.extractedAmount != null
                ? "¥" + reviewTarget.extractedAmount.toFixed(2)
                : t("common.none")
            }}
          </div>
          <div
            v-if="reviewTarget.extractedAmount == null"
            class="flex flex-col gap-1.5"
          >
            <Label>
              {{ t("home.reviewModal.manualAmountLabel") }}
              <span class="text-rose-600">{{
                t("home.reviewModal.manualAmountHint")
              }}</span>
            </Label>
            <Input
              v-model="manualAmountInput"
              type="number"
              step="0.01"
              :placeholder="t('home.reviewModal.manualAmountPlaceholder')"
            />
          </div>
          <p class="text-xs text-muted-foreground">
            {{ t("home.reviewModal.hint") }}
          </p>
        </CardContent>
        <CardFooter class="justify-end gap-2">
          <Button variant="ghost" @click="reviewModal = false">{{
            t("common.cancel")
          }}</Button>
          <Button variant="destructive" @click="submitReview('unqualified')">
            {{
              submitFlow
                ? t("home.reviewModal.reject")
                : t("home.reviewModal.unqualify")
            }}
          </Button>
          <Button @click="submitReview('qualified')">
            {{
              submitFlow
                ? t("home.reviewModal.approve")
                : t("home.reviewModal.qualify")
            }}
          </Button>
        </CardFooter>
      </Card>
    </div>

    <!-- email report modal -->
    <div
      v-if="reportModal"
      class="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      @click.self="reportModal = false"
    >
      <Card class="w-full max-w-md">
        <CardHeader>
          <CardTitle>{{ t("home.reportModal.title") }}</CardTitle>
          <CardDescription>{{ t("home.reportModal.desc") }}</CardDescription>
        </CardHeader>
        <CardContent class="flex flex-col gap-2">
          <Label>{{ t("home.reportModal.toLabel") }}</Label>
          <Input
            v-model="reportTo"
            type="email"
            placeholder="finance@example.com"
          />
          <i18n-t
            keypath="home.reportModal.needMailConfig"
            tag="p"
            class="text-xs text-muted-foreground"
          >
            <template #link>
              <NuxtLink to="/settings" class="underline">{{
                t("home.reportModal.mailSettingsLink")
              }}</NuxtLink>
            </template>
          </i18n-t>
        </CardContent>
        <CardFooter class="justify-end gap-2">
          <Button
            variant="ghost"
            :disabled="sendingReport"
            @click="reportModal = false"
          >
            {{ t("common.cancel") }}
          </Button>
          <Button :disabled="sendingReport" @click="sendReport">
            <Icon spec="Send" :size="14" />
            {{
              sendingReport
                ? t("home.reportModal.sending")
                : t("home.reportModal.send")
            }}
          </Button>
        </CardFooter>
      </Card>
    </div>
    <!-- file preview: full-size dialog, and the hover peek (fixed, on top of the table) -->
    <FilePreview v-model="previewId" :files="previewable" />
    <Teleport to="body">
      <div
        v-if="peek"
        class="pointer-events-none fixed z-40 overflow-hidden rounded-lg border bg-background shadow-xl"
        :style="{
          left: `${peek.left}px`,
          top: `${peek.top}px`,
          width: PEEK.w + 'px',
          height: PEEK.h + 'px',
        }"
      >
        <iframe
          :key="peek.id"
          :src="`/api/invoice/${peek.id}/file#toolbar=0&navpanes=0&view=FitH`"
          class="h-full w-full border-0 bg-white"
          :title="t('campaign.preview')"
        />
      </div>
    </Teleport>
  </div>
</template>
