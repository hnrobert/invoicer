<script setup lang="ts">
// The review step of item matching: the server's PROPOSAL (which files seem
// to belong to one item, and a name for each) as editable cards. Nothing is
// written until 确认; until then every move is local state. Files can be
// dragged between cards, to an existing item, or to the unassigned pool —
// and, for the keyboard, selected and moved with the 移到… select.
import type {
  ItemConfirmBody,
  ItemConfirmGroup,
  ItemProposalResponse,
  ItemPublic,
} from "#shared/api";
import type { Confidence, ProposalPass } from "#shared/automatch";
import type { InvoicePublic } from "#shared/types";

const props = defineProps<{
  proposal: ItemProposalResponse;
  existingItems: ItemPublic[];
  invoices: InvoicePublic[];
  busy?: boolean;
}>();
const emit = defineEmits<{
  confirm: [body: ItemConfirmBody];
  close: [];
}>();

const { t } = useI18n();

interface Group {
  key: string;
  name: string;
  /** Set when the files go to an item that already exists. */
  itemId: number | null;
  files: number[];
  pass: ProposalPass;
  confidence: Confidence;
}

const fileOf = computed(
  () => new Map(props.proposal.files.map((f) => [f.id, f])),
);
const reasonOf = computed(
  () => new Map(props.proposal.leftover.map((l) => [l.id, l.reason])),
);
const itemName = (id: number | null) =>
  id == null ? "" : (props.existingItems.find((i) => i.id === id)?.name ?? "");

const groups = ref<Group[]>(
  props.proposal.clusters.map((c) => ({
    key: c.key,
    name: c.name,
    itemId: c.itemId,
    files: [...c.invoices, ...c.evidence],
    pass: c.pass,
    confidence: c.confidence,
  })),
);
const pool = ref<number[]>(props.proposal.leftover.map((l) => l.id));
let serial = 0;

/** The working group for an existing item (created on first use). */
function groupFor(itemId: number): Group {
  let g = groups.value.find((x) => x.itemId === itemId);
  if (!g) {
    g = {
      key: `i${itemId}`,
      name: itemName(itemId),
      itemId,
      files: [],
      pass: "exact",
      confidence: "high",
    };
    groups.value.push(g);
  }
  return g;
}
function takeOut(id: number): void {
  for (const g of groups.value) {
    const i = g.files.indexOf(id);
    if (i >= 0) g.files.splice(i, 1);
  }
  const p = pool.value.indexOf(id);
  if (p >= 0) pool.value.splice(p, 1);
}
/** `target` is a working group's key, or "pool". */
function moveTo(ids: number[], target: string): void {
  const g = groups.value.find((x) => x.key === target);
  if (target !== "pool" && !g) return;
  for (const id of ids) takeOut(id);
  if (target === "pool") pool.value.push(...ids);
  else g!.files.push(...ids);
}
function merge(key: string, target: string): void {
  const g = groups.value.find((x) => x.key === key);
  if (!g || !target) return;
  moveTo(g.files, target);
  groups.value = groups.value.filter((x) => x.key !== key);
}
function splitOff(id: number): void {
  takeOut(id);
  groups.value.push({
    key: `s${++serial}`,
    name: "",
    itemId: null,
    files: [id],
    pass: "single",
    confidence: "medium",
  });
}

// every card (an emptied one too: files can be moved back into it) and the
// pool are targets of the move/merge selects
const targets = computed(() => [
  ...groups.value.map((g) => ({
    value: g.key,
    label:
      g.itemId != null
        ? `${t("campaign.match.existing")} · ${g.name}`
        : g.name || t("campaign.match.itemNamePh"),
  })),
  { value: "pool", label: t("campaign.match.unassigned") },
]);

// selection + the 移到… select: the keyboard route
const selected = ref<number[]>([]);
const moveTarget = ref("");
function toggle(id: number, multi: boolean) {
  selected.value = multi
    ? selected.value.includes(id)
      ? selected.value.filter((x) => x !== id)
      : [...selected.value, id]
    : selected.value[0] === id
      ? []
      : [id];
}
function moveSelected() {
  if (!moveTarget.value || !selected.value.length) return;
  moveTo(selected.value, moveTarget.value);
  selected.value = [];
  moveTarget.value = "";
}

// drag & drop
const dragging = ref<number[]>([]);
function onDragStart(e: DragEvent, id: number) {
  dragging.value = selected.value.includes(id) ? [...selected.value] : [id];
  e.dataTransfer?.setData("text/plain", String(id));
  if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
}
function onDrop(target: string) {
  if (dragging.value.length) moveTo(dragging.value, target);
  dragging.value = [];
}

// preview
const previewId = ref<number | null>(null);
const previewFiles = computed(() =>
  props.invoices.filter((i) => i.fileType === "pdf" || i.fileType === "image"),
);

const payload = computed<ItemConfirmGroup[]>(() =>
  groups.value
    .filter((g) => g.files.length)
    .map((g) => ({
      name: g.name.trim(),
      itemId: g.itemId,
      invoiceIds: g.files,
    })),
);
const newCount = computed(
  () => payload.value.filter((g) => g.itemId == null).length,
);
const attachCount = computed(() => payload.value.length - newCount.value);
const canConfirm = computed(
  () =>
    payload.value.length > 0 &&
    payload.value.every((g) => g.itemId != null || g.name),
);
function confirm() {
  if (canConfirm.value) emit("confirm", { groups: payload.value });
}

const money = (n: number | null) => (n == null ? "—" : `¥${n.toFixed(2)}`);
const badge = (p: ProposalPass) => t(`campaign.match.pass.${p}`);
const reason = (r: string | undefined) =>
  r ? t(`campaign.match.leftover.${r}`) : "";

function onKey(e: KeyboardEvent) {
  if (e.key === "Escape" && previewId.value == null) emit("close");
}
onMounted(() => window.addEventListener("keydown", onKey));
onUnmounted(() => window.removeEventListener("keydown", onKey));
</script>

<template>
  <div class="flex flex-col gap-4">
    <div class="flex flex-wrap items-center gap-3">
      <h3 class="text-base font-semibold">{{ t("campaign.match.title") }}</h3>
      <p class="text-sm text-muted-foreground">
        {{ t("campaign.match.hint") }}
      </p>
      <div class="ml-auto flex gap-2">
        <Button
          variant="outline"
          size="sm"
          :disabled="busy"
          @click="emit('close')"
        >
          {{ t("campaign.match.cancel") }}
        </Button>
        <Button size="sm" :disabled="!canConfirm || busy" @click="confirm">
          {{ t("campaign.match.confirm") }}
          <span class="text-xs opacity-80">
            · {{ t("campaign.match.newItems", { a: newCount }) }}
            <template v-if="attachCount">
              · {{ t("campaign.match.attachItems", { b: attachCount }) }}
            </template>
          </span>
        </Button>
      </div>
    </div>

    <!-- keyboard route: pick files, pick a target, move -->
    <div class="flex flex-wrap items-center gap-2 text-xs">
      <span class="text-muted-foreground">
        {{ t("campaign.match.selected", { n: selected.length }) }}
      </span>
      <select
        v-model="moveTarget"
        class="h-8 max-w-72 rounded-md border bg-background px-2 text-sm"
      >
        <option value="">{{ t("campaign.match.pickTarget") }}</option>
        <option v-for="o in targets" :key="o.value" :value="o.value">
          {{ o.label }}
        </option>
      </select>
      <Button
        variant="outline"
        size="sm"
        :disabled="!moveTarget || !selected.length"
        @click="moveSelected"
      >
        {{ t("campaign.match.move") }}
      </Button>
    </div>

    <p
      v-if="proposal.inFlight"
      class="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-300"
    >
      {{ t("campaign.match.inFlight", { n: proposal.inFlight }) }}
    </p>
    <p
      v-if="!groups.some((g) => g.files.length) && !pool.length"
      class="text-sm text-muted-foreground"
    >
      {{ t("campaign.match.none") }}
    </p>

    <!-- proposed items -->
    <div class="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
      <div
        v-for="g in groups"
        :key="g.key"
        class="flex flex-col gap-2 rounded-lg border bg-background p-3"
        :class="dragging.length ? 'border-dashed border-primary/50' : ''"
        @dragover.prevent
        @drop.prevent="onDrop(g.key)"
      >
        <div class="flex items-center gap-2">
          <span
            v-if="g.confidence !== 'high'"
            class="size-2 shrink-0 rounded-full"
            :class="
              g.confidence === 'low'
                ? 'bg-amber-500'
                : 'border border-muted-foreground/60'
            "
            :title="t(`campaign.match.confidence.${g.confidence}`)"
          />
          <span
            v-if="g.files.length"
            class="rounded-full border border-sky-500/40 px-2 py-px text-[11px] text-sky-700 dark:text-sky-400"
            >{{ badge(g.pass) }}</span
          >
          <select
            v-if="targets.length > 1"
            class="ml-auto h-7 max-w-28 rounded border bg-background px-1 text-[11px] text-muted-foreground"
            :value="''"
            :title="t('campaign.match.mergeInto')"
            @change="merge(g.key, ($event.target as HTMLSelectElement).value)"
          >
            <option value="">{{ t("campaign.match.mergeInto") }}</option>
            <option
              v-for="o in targets.filter((o) => o.value !== g.key)"
              :key="o.value"
              :value="o.value"
            >
              {{ o.label }}
            </option>
          </select>
        </div>
        <template v-if="g.itemId != null">
          <div class="text-xs text-muted-foreground">
            {{ t("campaign.match.existing") }}
          </div>
          <div class="truncate text-sm font-medium" :title="g.name">
            {{ g.name }}
          </div>
        </template>
        <Input
          v-else
          v-model="g.name"
          class="h-8 text-sm font-medium"
          :placeholder="t('campaign.match.itemNamePh')"
        />
        <div v-if="!g.files.length" class="text-xs text-muted-foreground/60">
          {{ t("campaign.match.dropHere") }}
        </div>
        <div class="flex flex-wrap gap-1.5">
          <span
            v-for="id in g.files"
            :key="id"
            draggable="true"
            class="inline-flex max-w-full cursor-grab items-center gap-1 rounded border bg-accent/40 px-2 py-1 text-xs active:cursor-grabbing"
            :class="selected.includes(id) ? 'ring-2 ring-primary' : ''"
            @dragstart="onDragStart($event, id)"
            @dragend="dragging = []"
            @click.stop="toggle(id, $event.metaKey || $event.ctrlKey)"
          >
            <Icon
              :spec="
                fileOf.get(id)?.kind === 'invoice'
                  ? 'FileText'
                  : 'ClipboardList'
              "
              :size="12"
              class="shrink-0 text-muted-foreground"
            />
            <span class="max-w-44 truncate" :title="fileOf.get(id)?.filename">{{
              fileOf.get(id)?.filename
            }}</span>
            <span class="font-mono text-muted-foreground">{{
              money(fileOf.get(id)?.amount ?? null)
            }}</span>
            <button
              type="button"
              class="text-muted-foreground/70 hover:text-foreground"
              :title="t('campaign.preview')"
              @click.stop="previewId = id"
            >
              <Icon spec="Eye" :size="12" />
            </button>
            <button
              type="button"
              class="text-muted-foreground/70 hover:text-foreground"
              :title="t('campaign.match.split')"
              @click.stop="splitOff(id)"
            >
              <Icon spec="ArrowUpRight" :size="12" />
            </button>
            <button
              type="button"
              class="text-muted-foreground/70 hover:text-foreground"
              :title="t('campaign.match.toPool')"
              @click.stop="moveTo([id], 'pool')"
            >
              <Icon spec="X" :size="12" />
            </button>
          </span>
        </div>
      </div>
    </div>

    <!-- existing items: where a receipt uploaded later belongs -->
    <div
      v-if="
        existingItems.length &&
        (pool.length || groups.some((g) => g.files.length))
      "
      class="flex flex-col gap-1.5"
    >
      <h4 class="text-sm font-medium">{{ t("campaign.match.existing") }}</h4>
      <div class="flex flex-wrap gap-1.5">
        <button
          v-for="it in existingItems"
          :key="it.id"
          type="button"
          class="rounded-lg border px-3 py-1.5 text-left text-xs transition-colors hover:bg-accent/40"
          :class="dragging.length ? 'border-dashed border-primary/50' : ''"
          @dragover.prevent
          @drop.prevent="onDrop(groupFor(it.id).key)"
        >
          <span class="font-medium">{{ it.name }}</span>
          <span class="ml-1 text-muted-foreground">
            {{ t("campaign.items.actual") }} {{ it.actualTotal ?? "—" }}
          </span>
        </button>
      </div>
    </div>

    <!-- unassigned -->
    <div
      class="flex min-h-16 flex-col gap-1.5 rounded-lg border border-dashed p-3"
      :class="dragging.length ? 'border-primary/60 bg-accent/20' : ''"
      @dragover.prevent
      @drop.prevent="onDrop('pool')"
    >
      <h4 class="text-sm font-medium">
        {{ t("campaign.match.unassigned") }}
        <span class="font-mono text-xs text-muted-foreground">{{
          pool.length
        }}</span>
      </h4>
      <div class="flex flex-wrap gap-1.5">
        <span
          v-for="id in pool"
          :key="id"
          draggable="true"
          class="inline-flex max-w-full cursor-grab items-center gap-1 rounded border bg-background px-2 py-1 text-xs"
          :class="selected.includes(id) ? 'ring-2 ring-primary' : ''"
          @dragstart="onDragStart($event, id)"
          @dragend="dragging = []"
          @click.stop="toggle(id, $event.metaKey || $event.ctrlKey)"
        >
          <Icon
            :spec="
              fileOf.get(id)?.kind === 'invoice' ? 'FileText' : 'ClipboardList'
            "
            :size="12"
            class="shrink-0 text-muted-foreground"
          />
          <span class="max-w-44 truncate" :title="fileOf.get(id)?.filename">{{
            fileOf.get(id)?.filename
          }}</span>
          <span class="font-mono text-muted-foreground">{{
            money(fileOf.get(id)?.amount ?? null)
          }}</span>
          <span
            v-if="reason(reasonOf.get(id))"
            class="text-[11px] text-amber-700 dark:text-amber-400"
            >{{ reason(reasonOf.get(id)) }}</span
          >
          <button
            type="button"
            class="text-muted-foreground/70 hover:text-foreground"
            :title="t('campaign.preview')"
            @click.stop="previewId = id"
          >
            <Icon spec="Eye" :size="12" />
          </button>
        </span>
      </div>
    </div>

    <FilePreview v-model="previewId" :files="previewFiles" />
  </div>
</template>
