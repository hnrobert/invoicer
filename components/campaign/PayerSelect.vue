<script setup lang="ts">
// Payer picker for a reimbursement item. The payer is stored as the real name
// that goes on the claim form: pick a member of the organisation and the name
// is filled in from their account (display name, else username), still
// editable — an account may carry nothing but a username. Without an
// organisation it is the plain text field.
import type { OrgMemberName } from "#shared/api";

const props = defineProps<{
  /** Organisation whose members can be picked; null for a personal campaign. */
  orgId: string | null;
}>();
const model = defineModel<string>({ default: "" });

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
    // no longer a member, or offline — the text field still works on its own
  }
}
onMounted(load);
watch(() => props.orgId, load);

/** The member whose name is currently written, if any. */
const picked = computed(
  () =>
    members.value.find((m) => nameOf(m) === model.value.trim())?.userId ?? "",
);
function onPick(e: Event) {
  const m = members.value.find(
    (x) => x.userId === (e.target as HTMLSelectElement).value,
  );
  if (m) model.value = nameOf(m);
}
</script>

<template>
  <span class="flex min-w-0 gap-1">
    <select
      v-if="members.length"
      :value="picked"
      class="h-8 min-w-0 max-w-40 rounded-md border bg-background px-2 text-sm"
      :title="t('campaign.items.payerPick')"
      @change="onPick"
    >
      <option value="">{{ t("campaign.items.payerPick") }}</option>
      <option v-for="m in members" :key="m.userId" :value="m.userId">
        {{ nameOf(m) }}
      </option>
    </select>
    <Input v-model="model" class="h-8 min-w-0 text-sm" />
  </span>
</template>
