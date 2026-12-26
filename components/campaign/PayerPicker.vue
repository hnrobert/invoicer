<script setup lang="ts">
// Payer editor for a reimbursement item: who paid, and how much of the item
// each person advanced. One line adds a payer — an organisation member picked
// from the list OR a name typed by hand — and the lines under it hold each
// payer's part. A part left empty is the automatic even split of what the
// others did not take (shared/payers.ts); that figure is shown as the
// placeholder, since it follows the item total while invoices are recognised.
import type { ItemPayer, OrgMemberName } from "#shared/api";
import { payerShares, payersOverTotal } from "#shared/payers";

const props = defineProps<{
  /** Organisation whose members can be picked; null for a personal campaign. */
  orgId: string | null;
  /** The item's current total the parts are split against; null when unknown. */
  total: number | null;
}>();
const model = defineModel<ItemPayer[]>({ required: true });

const { t } = useI18n();
const members = ref<OrgMemberName[]>([]);
const nameOf = (m: OrgMemberName): string => m.displayName || m.name;
async function load() {
  members.value = [];
  const id = props.orgId;
  if (!id) return;
  try {
    const r = await $fetch<{ members: OrgMemberName[] }>(
      `/api/orgs/${id}/members`,
    );
    members.value = r.members;
  } catch {
    // no longer a member, or offline — a name can still be typed
  }
}
onMounted(load);
watch(() => props.orgId, load);

// ---------- add a payer ----------
const pick = ref("");
const typed = ref("");
const pickedMember = computed(() =>
  members.value.find((m) => m.userId === pick.value),
);
/** The name the add button would use: the member's, else what was typed. */
const nextName = computed(() =>
  (pickedMember.value ? nameOf(pickedMember.value) : typed.value).trim(),
);
const canAdd = computed(
  () =>
    !!nextName.value &&
    !model.value.some((p) => p.name === nextName.value) &&
    model.value.length < 20,
);
function add() {
  if (!canAdd.value) return;
  model.value.push({
    userId: pickedMember.value?.userId ?? null,
    name: nextName.value,
    amount: null,
  });
  pick.value = "";
  typed.value = "";
}
/** What is in each amount box as typed, so "100." survives while being typed. */
const drafts = reactive<Record<string, string>>({});
const shownAmount = (p: ItemPayer): string =>
  drafts[p.name] ?? (p.amount == null ? "" : String(p.amount));
function onAmount(p: ItemPayer, v: string | number) {
  const raw = String(v).trim();
  drafts[p.name] = raw;
  const n = raw === "" ? Number.NaN : Number(raw);
  p.amount = Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
}
// a fresh list (another item opened, the form reset) starts without drafts
watch(model, () => {
  for (const k of Object.keys(drafts)) delete drafts[k];
});
const placeholder = (i: number): string => {
  const share = shares.value[i];
  if (!share || share.specified) return "";
  return share.amount == null
    ? t("campaign.items.payerAutoUnknown")
    : t("campaign.items.payerAuto", { amount: share.amount.toFixed(2) });
};
const shares = computed(() => payerShares(model.value, props.total));
const over = computed(() => payersOverTotal(model.value, props.total));
</script>

<template>
  <div class="flex flex-col gap-1.5">
    <!-- add: a member from the organisation, or a name typed by hand -->
    <div class="flex items-center gap-1.5">
      <template v-if="members.length">
        <select
          v-model="pick"
          class="h-8 min-w-0 max-w-40 rounded-md border bg-background px-2 text-sm"
          :aria-label="t('campaign.items.payerPick')"
          @change="typed = ''"
        >
          <option value="">{{ t("campaign.items.payerPick") }}</option>
          <option v-for="m in members" :key="m.userId" :value="m.userId">
            {{ nameOf(m) }}
          </option>
        </select>
        <span class="shrink-0 text-xs text-muted-foreground">{{
          t("campaign.items.payerOr")
        }}</span>
      </template>
      <Input
        v-model="typed"
        class="h-8 min-w-0 flex-1 text-sm"
        :placeholder="t('campaign.items.payerNamePh')"
        @keydown.enter.prevent="add"
      />
      <Button
        type="button"
        size="sm"
        variant="outline"
        class="shrink-0"
        :disabled="!canAdd"
        @click="add"
      >
        <Icon spec="Plus" :size="14" />
        {{ t("campaign.items.addPayer") }}
      </Button>
    </div>

    <!-- each payer's part -->
    <div v-if="model.length" class="flex flex-col gap-1">
      <div
        v-for="(p, i) in model"
        :key="p.name"
        class="flex items-center gap-2 text-xs"
      >
        <span class="w-28 truncate" :title="p.name">{{ p.name }}</span>
        <span class="text-muted-foreground">¥</span>
        <Input
          :model-value="shownAmount(p)"
          inputmode="decimal"
          class="h-8 w-40 font-mono text-sm"
          :placeholder="placeholder(i)"
          :aria-label="t('campaign.items.payerAmount', { name: p.name })"
          @update:model-value="(v) => onAmount(p, v)"
        />
        <button
          type="button"
          class="text-muted-foreground hover:text-foreground"
          :title="t('campaign.items.removePayer')"
          @click="model.splice(i, 1)"
        >
          <Icon spec="X" :size="14" />
        </button>
      </div>
      <p
        v-if="total == null && model.some((p) => p.amount == null)"
        class="text-[11px] text-muted-foreground"
      >
        {{ t("campaign.items.payerAutoHint") }}
      </p>
      <p v-if="over" class="text-[11px] text-red-600 dark:text-red-400">
        {{ t("campaign.items.payerOverTotal") }}
      </p>
    </div>
  </div>
</template>
