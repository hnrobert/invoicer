<script setup lang="ts">
// Reimbursement items (报销条目) — the campaign's default tab. ONE project
// per item (its invoice plus same-price quotation/receipt evidence); invoice
// files attach as attributes. No budget concept anywhere. Pure view + forms:
// all state/API calls live in the parent (CampaignDetail) so the files-tab
// row selects share one source.
import type { ItemCreateBody, ItemPayer, ItemPublic } from "#shared/api";
import { payerShares, payersNote } from "#shared/payers";
import type { InvoicePublic } from "#shared/types";
import { UPLOAD_ACCEPT, pickUploads } from "~/lib/uploadAccept";

const { t } = useI18n();

const props = defineProps<{
  items: ItemPublic[];
  channels: { id: number; name: string }[];
  invoices: InvoicePublic[];
  canManage: boolean;
  /** Owning organisation — where the payer is picked from; null if personal. */
  orgId: string | null;
  /** May upload here: shows the "add from files" entry. */
  canUpload: boolean;
  /** Recognition still running: the sorting hint waits for it. */
  hasPending: boolean;
}>();

const emit = defineEmits<{
  create: [payload: ItemCreateBody];
  update: [itemId: number, payload: ItemCreateBody];
  remove: [itemId: number];
  attach: [invoiceIds: number[], itemId: number | null];
  upload: [files: File[]];
  match: [];
}>();

// ---------- display helpers ----------
function fmt(n: number | null | undefined, digits = 2): string {
  return n == null ? "—" : n.toFixed(digits);
}
function channelName(gid: number | null): string {
  return gid == null
    ? ""
    : (props.channels.find((g) => g.id === gid)?.name ?? "");
}
/** Completeness badges: 缺发票 / 缺佐证 — driven by the item's own
 * requirement flags (requireInvoice / requireEvidence, editable in the
 * inline form below); flags default ON for every item. */
function missingDocs(it: ItemPublic): string[] {
  const miss: string[] = [];
  if (it.requireInvoice !== false && !it.hasInvoice) miss.push("invoice");
  if (it.requireEvidence !== false && !it.hasEvidence) miss.push("evidence");
  return miss;
}

/** Invoice total vs evidence (order-screenshot) total — warn when both
 * are known and differ (OCR drift or a genuinely missing piece). */
function amountMismatch(it: ItemPublic): { inv: number; ev: number } | null {
  if (it.actualTotal == null || it.evidenceTotal == null) return null;
  return Math.abs(it.actualTotal - it.evidenceTotal) > 0.005
    ? { inv: it.actualTotal, ev: it.evidenceTotal }
    : null;
}
// channel filter: chips above the list (全部 / each channel). State lives in the
// URL (?channel=) — owned by the parent (CampaignDetail) so the files tab and
// the exports share the same scope.
const channelFilter = defineModel<number | "all">("channel", {
  default: "all",
});
// payer filter: second chip row — each badge shows the person's advance
// total in this view, right inside the badge (?payer=). A part left to the
// automatic split counts as that split.
const payerFilter = defineModel<string | "all">("payer", { default: "all" });
const payers = computed(() => {
  // scoped to the current channel filter — the badges answer "who advanced
  // what IN THIS VIEW", not campaign-wide.
  const scope =
    channelFilter.value === "all"
      ? props.items
      : props.items.filter((i) => i.channelId === channelFilter.value);
  const totals = new Map<string, number>();
  for (const it of scope)
    for (const p of payerShares(it.payers, it.actualTotal))
      totals.set(p.name, (totals.get(p.name) ?? 0) + (p.amount ?? 0));
  return [...totals.entries()]
    .map(([name, total]) => ({
      name,
      total: Math.round(total * 100) / 100,
    }))
    .sort((a, b) => b.total - a.total);
});
const filteredItems = computed(() =>
  props.items.filter(
    (i) =>
      (channelFilter.value === "all" || i.channelId === channelFilter.value) &&
      (payerFilter.value === "all" ||
        i.payers.some((p) => p.name === payerFilter.value)),
  ),
);
const sumActual = computed(() => {
  const xs = filteredItems.value
    .map((i) => i.actualTotal)
    .filter((x): x is number => x != null);
  return xs.length
    ? Math.round(xs.reduce((s, x) => s + x, 0) * 100) / 100
    : null;
});

// ---------- add: from files, or by hand ----------
const manualOpen = ref(false);
const itemFileInput = ref<HTMLInputElement | null>(null);
function onItemFiles(list: FileList | null) {
  const files = pickUploads(list);
  if (files.length) emit("upload", files);
}

// ---------- expand + edit ----------
/** One item's form values; the new-item form and the inline edit form each
 * hold their own, so typing a new item never rewrites the row being edited. */
interface ItemForm {
  name: string;
  channelId: number | "";
  payers: ItemPayer[];
  note: string;
  quantity: string | number;
  requireInvoice: boolean;
  requireEvidence: boolean;
}
const blankForm = (): ItemForm => ({
  name: "",
  channelId: "",
  payers: [],
  note: "",
  quantity: "",
  requireInvoice: true,
  requireEvidence: true,
});
const formOf = (it: ItemPublic): ItemForm => ({
  name: it.name,
  channelId: it.channelId ?? "",
  payers: it.payers.map((p) => ({ ...p })),
  note: it.note ?? "",
  requireInvoice: it.requireInvoice !== false,
  requireEvidence: it.requireEvidence !== false,
  quantity: it.quantity ?? "",
});
const payloadOf = (f: ItemForm): ItemCreateBody => ({
  name: f.name,
  channelId: f.channelId === "" ? null : Number(f.channelId),
  // the whole list, every time: a payer removed in the form must go
  payers: f.payers.map((p) => ({ ...p })),
  note: f.note,
  requireInvoice: f.requireInvoice,
  requireEvidence: f.requireEvidence,
  quantity: f.quantity === "" || f.quantity == null ? null : Number(f.quantity),
});

const expanded = ref<number | null>(null);
const form = reactive<ItemForm>(blankForm());
const editForm = reactive<ItemForm>(blankForm());
function toggle(id: number) {
  expanded.value = expanded.value === id ? null : id;
  if (expanded.value != null) {
    const it = props.items.find((x) => x.id === expanded.value);
    if (it) Object.assign(editForm, formOf(it));
  }
}
function resetForm() {
  Object.assign(form, blankForm());
}
function submitForm() {
  emit("create", payloadOf(form));
  resetForm();
}
/** Saving an edit leaves the row open with what was typed in it — the saved
 * values — instead of blanking the form while it is still on screen. */
function submitEdit() {
  const id = expanded.value;
  if (id == null) return;
  emit("update", id, payloadOf(editForm));
}
function removeItem(it: ItemPublic) {
  if (!confirm(t("campaign.items.deleteConfirm", { name: it.name }))) return;
  emit("remove", it.id);
}

// ---------- attach / detach ----------
function attachedOf(it: ItemPublic): InvoicePublic[] {
  return props.invoices.filter((r) => r.itemId === it.id);
}
const unattached = computed(() =>
  props.invoices.filter((r) => r.itemId == null),
);
const attachPick = ref<Record<number, string>>({});
function attach(it: ItemPublic) {
  const v = attachPick.value[it.id];
  if (!v) return;
  emit("attach", [Number(v)], it.id);
  attachPick.value[it.id] = "";
}
function detach(it: ItemPublic, invoiceId: number) {
  emit("attach", [invoiceId], null);
}

function statusCls(s: string): string {
  if (s === "qualified") return "text-emerald-600 dark:text-emerald-400";
  if (s === "manual") return "text-amber-600 dark:text-amber-400";
  return "text-red-600 dark:text-red-400";
}
function statusLabel(s: string): string {
  return t(`home.status.${s}`);
}
function counted(i: InvoicePublic): number | null {
  // a typed amount beats the recognised one, as everywhere else
  return i.manualAmount ?? i.extractedAmount;
}

// ---------- file preview ----------
/** Clicking an attached file opens it in the full-size preview; a PDF or an
 * image only — a 数电票 (XML / OFD) file has nothing to show. */
function previewableFile(i: InvoicePublic): boolean {
  return i.fileType === "pdf" || i.fileType === "image";
}
const previewId = ref<number | null>(null);
const previewFiles = computed(() => props.invoices.filter(previewableFile));
</script>

<template>
  <div class="flex flex-col gap-3">
    <!-- files recognised but not sorted into items yet: the matcher has a
         proposal for them, nothing is created until the user confirms it -->
    <div
      v-if="(canManage || canUpload) && !hasPending && unattached.length"
      class="flex flex-wrap items-center gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm"
    >
      <span class="text-amber-800 dark:text-amber-300">{{
        t("campaign.items.pendingMatch", { n: unattached.length })
      }}</span>
      <Button
        size="sm"
        variant="outline"
        class="ml-auto border-amber-500/50"
        @click="emit('match')"
        >{{ t("campaign.items.goMatch") }}</Button
      >
    </div>
    <p v-else-if="hasPending" class="text-sm text-muted-foreground">
      {{ t("campaign.items.recognizing") }}
    </p>

    <!-- two ways to add an item: let the matcher sort uploaded files, or by hand -->
    <div
      v-if="canManage || canUpload"
      class="flex flex-wrap items-center gap-2"
    >
      <template v-if="canUpload">
        <Button variant="outline" size="sm" @click="itemFileInput?.click()">
          <Icon spec="Upload" :size="14" />
          {{ t("campaign.items.addFromFiles") }}
        </Button>
        <input
          ref="itemFileInput"
          type="file"
          multiple
          hidden
          :accept="UPLOAD_ACCEPT"
          @change="
            onItemFiles(($event.target as HTMLInputElement).files);
            ($event.target as HTMLInputElement).value = '';
          "
        />
      </template>
      <Button
        v-if="canManage"
        :variant="manualOpen ? 'secondary' : 'outline'"
        size="sm"
        @click="manualOpen = !manualOpen"
      >
        <Icon spec="Plus" :size="14" />
        {{ t("campaign.items.addManual") }}
      </Button>
    </div>

    <!-- totals strip -->
    <div
      v-if="items.length"
      class="flex flex-wrap items-baseline gap-x-6 gap-y-1 text-sm"
    >
      <span class="text-muted-foreground">{{
        t("campaign.items.count", { n: items.length })
      }}</span>
      <span>
        {{ t("campaign.items.sumActual") }}
        <span class="font-mono font-medium">{{
          sumActual == null ? "—" : fmt(sumActual)
        }}</span>
      </span>
    </div>

    <!-- channel filter chips -->
    <div
      v-if="channels.length > 1 && items.length"
      class="flex flex-wrap items-center gap-1.5"
    >
      <button
        type="button"
        class="rounded-full border px-2.5 py-1 text-xs transition-colors"
        :class="
          channelFilter === 'all'
            ? 'border-primary bg-primary text-primary-foreground'
            : 'text-muted-foreground hover:bg-accent'
        "
        @click="channelFilter = 'all'"
      >
        {{ t("campaign.items.allChannels") }}
      </button>
      <button
        v-for="g in channels"
        :key="g.id"
        type="button"
        class="rounded-full border px-2.5 py-1 text-xs transition-colors"
        :class="
          channelFilter === g.id
            ? 'border-primary bg-primary text-primary-foreground'
            : 'text-muted-foreground hover:bg-accent'
        "
        @click="channelFilter = g.id"
      >
        {{ g.name }}
      </button>
    </div>

    <!-- payer filter chips (below the channel row) -->
    <div v-if="payers.length" class="flex flex-wrap items-center gap-1.5">
      <button
        type="button"
        class="rounded-full border px-2.5 py-1 text-xs transition-colors"
        :class="
          payerFilter === 'all'
            ? 'border-primary bg-primary text-primary-foreground'
            : 'text-muted-foreground hover:bg-accent'
        "
        @click="payerFilter = 'all'"
      >
        {{ t("campaign.items.allPayers") }}
      </button>
      <button
        v-for="p in payers"
        :key="p.name"
        type="button"
        class="rounded-full border px-2.5 py-1 text-xs transition-colors"
        :class="
          payerFilter === p.name
            ? 'border-primary bg-primary text-primary-foreground'
            : 'text-muted-foreground hover:bg-accent'
        "
        @click="payerFilter = p.name"
      >
        {{ p.name }}
        <span class="font-mono">¥{{ p.total.toFixed(2) }}</span>
      </button>
    </div>

    <!-- item rows -->
    <div v-if="items.length" class="overflow-hidden rounded-lg border">
      <div
        v-for="it in filteredItems"
        :key="it.id"
        class="border-t first:border-t-0"
      >
        <button
          type="button"
          class="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-left text-sm transition-colors hover:bg-accent/40"
          @click="toggle(it.id)"
        >
          <Icon
            :spec="expanded === it.id ? 'ChevronDown' : 'ChevronRight'"
            :size="14"
            class="shrink-0 text-muted-foreground"
          />
          <span class="font-medium">{{ it.name }}</span>
          <span
            v-if="it.quantity != null"
            class="rounded-full bg-accent px-1.5 py-px font-mono text-[11px] text-muted-foreground"
            >×{{ it.quantity }}</span
          >
          <span
            v-if="channelName(it.channelId)"
            class="rounded-full border border-sky-500/40 px-2 py-px text-[11px] text-sky-700 dark:text-sky-400"
            >{{ channelName(it.channelId) }}</span
          >
          <span v-if="it.payers.length" class="text-xs text-muted-foreground"
            >{{ t("campaign.items.payer") }}:
            {{ payersNote(it.payers, it.actualTotal) }}</span
          >
          <span
            v-else
            class="text-xs text-muted-foreground/60 hover:text-muted-foreground"
            >+ {{ t("campaign.items.payer") }}</span
          >
          <!-- the note (participants, what it was for…) — the full text on hover -->
          <span
            v-if="it.note"
            class="max-w-80 truncate text-xs text-muted-foreground"
            :title="it.note"
            >{{ it.note }}</span
          >
          <span
            v-for="miss in missingDocs(it)"
            :key="miss"
            class="flex items-center gap-1 rounded-full border border-rose-500/40 bg-rose-500/10 px-2 py-0.5 text-[11px] font-medium text-rose-700 dark:text-rose-400"
          >
            <Icon spec="FileWarning" :size="12" />
            {{
              miss === "invoice"
                ? t("campaign.items.needInvoice")
                : t("campaign.items.needEvidence")
            }}
          </span>
          <span
            v-if="amountMismatch(it)"
            class="flex items-center gap-1 rounded-full border border-amber-500/50 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-400"
            :title="t('campaign.items.mismatchHint')"
          >
            <Icon spec="TriangleAlert" :size="12" />
            {{
              t("campaign.items.mismatch", {
                inv: amountMismatch(it)!.inv,
                ev: amountMismatch(it)!.ev,
              })
            }}
          </span>
          <span class="ml-auto flex items-center gap-3">
            <span
              v-if="!it.invoiceCount"
              class="rounded-full border border-muted-foreground/30 px-2 py-0.5 text-[11px] text-muted-foreground"
              >{{ t("campaign.items.noInvoice") }}</span
            >
            <span
              v-else
              class="rounded-full bg-accent px-2 py-px text-[11px] text-muted-foreground"
              >{{ it.invoiceCount }}</span
            >
            <span class="text-xs"
              >{{ t("campaign.items.actual") }}
              <span class="font-mono font-medium">{{
                fmt(it.actualTotal)
              }}</span></span
            >
          </span>
        </button>

        <!-- expanded: evidence + inline edit -->
        <div v-if="expanded === it.id" class="border-t bg-accent/20 px-3 py-3">
          <div class="flex flex-col gap-2 text-sm">
            <div
              v-for="r in attachedOf(it)"
              :key="r.id"
              class="flex flex-wrap items-center gap-x-3 gap-y-1"
            >
              <Icon
                :spec="r.kind === 'invoice' ? 'FileText' : 'ClipboardList'"
                :size="13"
                class="text-muted-foreground"
              />
              <!-- click the file name to preview it -->
              <button
                v-if="previewableFile(r)"
                type="button"
                class="flex min-w-0 max-w-64 items-center gap-1 rounded text-left underline-offset-2 hover:text-foreground hover:underline"
                :title="t('campaign.preview')"
                @click="previewId = r.id"
              >
                <span class="truncate">{{ r.filename }}</span>
                <Icon spec="Eye" :size="12" class="shrink-0 opacity-60" />
              </button>
              <span v-else class="max-w-60 truncate" :title="r.filename">{{
                r.filename
              }}</span>
              <span
                v-if="r.kind !== 'invoice'"
                class="rounded-full border border-sky-500/40 px-2 py-px text-[11px] text-sky-700 dark:text-sky-400"
                >{{
                  r.kind === "quotation"
                    ? t("home.kind.quotation")
                    : t("home.kind.receipt")
                }}</span
              >
              <span class="font-mono text-xs">{{
                counted(r) == null ? "—" : fmt(counted(r))
              }}</span>
              <span class="text-xs" :class="statusCls(r.status)">{{
                statusLabel(r.status)
              }}</span>
              <button
                v-if="canManage"
                type="button"
                class="ml-auto text-xs text-muted-foreground hover:text-foreground"
                @click="detach(it, r.id)"
              >
                {{ t("campaign.items.detach") }}
              </button>
            </div>
            <p
              v-if="!attachedOf(it).length"
              class="text-xs text-muted-foreground"
            >
              {{ t("campaign.items.noInvoiceNote") }}
            </p>

            <div
              v-if="canManage && unattached.length"
              class="flex items-center gap-2 pt-1"
            >
              <select
                v-model="attachPick[it.id]"
                class="max-w-55 rounded-md border bg-background px-2 py-1 text-xs"
              >
                <option value="">{{ t("campaign.items.pickFile") }}</option>
                <option v-for="r in unattached" :key="r.id" :value="r.id">
                  {{ r.filename }}
                </option>
              </select>
              <Button
                size="sm"
                variant="outline"
                :disabled="!attachPick[it.id]"
                @click="attach(it)"
              >
                {{ t("campaign.items.attach") }}
              </Button>
            </div>
          </div>

          <!-- inline edit form -->
          <div v-if="canManage" class="mt-3 border-t pt-3">
            <div class="grid gap-2 sm:grid-cols-3">
              <label class="flex flex-col gap-1 text-xs">
                {{ t("campaign.items.name") }}
                <Input v-model="editForm.name" class="h-8 text-sm" />
              </label>
              <label class="flex w-24 flex-col gap-1 text-xs">
                {{ t("campaign.items.qty") }}
                <Input
                  v-model="editForm.quantity"
                  class="h-8 text-sm"
                  inputmode="numeric"
                />
              </label>
              <label class="flex flex-col gap-1 text-xs">
                {{ t("campaign.items.channel") }}
                <select
                  v-model="editForm.channelId"
                  class="h-8 rounded-md border bg-background px-2 text-sm"
                >
                  <option value="">—</option>
                  <option v-for="g in channels" :key="g.id" :value="g.id">
                    {{ g.name }}
                  </option>
                </select>
              </label>
              <label class="flex flex-col gap-1 text-xs sm:col-span-2">
                {{ t("campaign.items.payer") }}
                <PayerPicker
                  v-model="editForm.payers"
                  :org-id="orgId"
                  :total="it.actualTotal"
                />
              </label>
              <label class="flex flex-col gap-1 text-xs sm:col-span-3">
                {{ t("campaign.items.note") }}
                <Input v-model="editForm.note" class="h-8 text-sm" />
              </label>
              <div class="flex items-center gap-4 text-xs sm:col-span-3">
                <label class="flex items-center gap-1.5">
                  <input
                    v-model="editForm.requireInvoice"
                    type="checkbox"
                    class="size-4 accent-(--color-primary)"
                  />
                  {{ t("campaign.items.reqInvoice") }}
                </label>
                <label class="flex items-center gap-1.5">
                  <input
                    v-model="editForm.requireEvidence"
                    type="checkbox"
                    class="size-4 accent-(--color-primary)"
                  />
                  {{ t("campaign.items.reqEvidence") }}
                </label>
              </div>
            </div>
            <div class="mt-2 flex gap-2">
              <Button
                size="sm"
                :disabled="!editForm.name.trim()"
                @click="submitEdit"
              >
                {{ t("titles.save") }}
              </Button>
              <Button size="sm" variant="ghost" @click="expanded = null">
                {{ t("common.cancel") }}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                class="ml-auto text-red-600 hover:text-red-500 dark:text-red-400"
                @click="removeItem(it)"
              >
                {{ t("campaign.items.delete") }}
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>
    <p v-else class="text-sm text-muted-foreground">
      {{ t("campaign.items.empty") }}
    </p>

    <!-- new item form (manager only, opened by 手动添加) -->
    <form
      v-if="canManage && manualOpen"
      class="flex flex-wrap items-end gap-2 rounded-lg border p-3"
      @submit.prevent="submitForm"
    >
      <label class="flex min-w-40 flex-col gap-1 text-xs">
        {{ t("campaign.items.name") }}
        <Input v-model="form.name" class="h-8 text-sm" required />
      </label>
      <label class="flex w-24 flex-col gap-1 text-xs">
        {{ t("campaign.items.qty") }}
        <Input
          v-model="form.quantity"
          class="h-8 text-sm"
          inputmode="numeric"
        />
      </label>
      <label class="flex flex-col gap-1 text-xs">
        {{ t("campaign.items.channel") }}
        <select
          v-model="form.channelId"
          class="h-8 rounded-md border bg-background px-2 text-sm"
        >
          <option value="">—</option>
          <option v-for="g in channels" :key="g.id" :value="g.id">
            {{ g.name }}
          </option>
        </select>
      </label>
      <label class="flex min-w-80 flex-col gap-1 text-xs">
        {{ t("campaign.items.payer") }}
        <PayerPicker v-model="form.payers" :org-id="orgId" :total="null" />
      </label>
      <label class="flex min-w-40 flex-1 flex-col gap-1 text-xs">
        {{ t("campaign.items.note") }}
        <Input v-model="form.note" class="h-8 text-sm" />
      </label>
      <Button type="submit" size="sm" :disabled="!form.name.trim()">
        <Icon spec="Plus" :size="14" />
        {{ t("campaign.items.new") }}
      </Button>
    </form>

    <FilePreview v-model="previewId" :files="previewFiles" />
  </div>
</template>
