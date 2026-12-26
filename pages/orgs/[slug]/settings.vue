<script setup lang="ts">
// GitHub org → Settings: left section nav (General / Roles / Migration /
// Transfers / Audit / Danger zone) + right content, driven by ?section=.
// Owner/Admin only (server enforces every endpoint used here).
import type {
  AuditResponse,
  OrgSignatureResponse,
  OrgTransfersResponse,
  RolesResponse,
} from "#shared/api";
import type { CampaignPublic } from "#shared/types";

definePageMeta({ layout: "default" });
const { t } = useI18n();
const route = useRoute();
const slug = route.params.slug as string;
useHead({ title: () => `${t("orgs.tabs.settings")} · ${slug}` });

const section = computed(() =>
  [
    "general",
    "titles",
    "roles",
    "migration",
    "transfers",
    "audit",
    "danger",
  ].includes(String(route.query.section))
    ? (route.query.section as string)
    : "general",
);
const secUrl = (key: string) => ({ path: route.path, query: { section: key } });

const { org, full, loading, notFound, isPrivileged, myRole, visibility, load } =
  useOrgContext(slug);
const { leave, remove } = useOrgs();

// ---------- general: organization name (Better Auth organization.update) ----------
const nameDraft = ref("");
const slugDraft = ref("");
watch(
  org,
  (o) => {
    nameDraft.value = o?.name ?? "";
    slugDraft.value = o?.slug ?? "";
  },
  { immediate: true },
);
const nameSaving = ref(false);
const slugValid = computed(() =>
  /^[a-z0-9][a-z0-9-]*$/.test(slugDraft.value.trim()),
);
const nameDirty = computed(
  () =>
    !!org.value &&
    !nameSaving.value &&
    slugValid.value &&
    ((nameDraft.value.trim() !== org.value.name &&
      nameDraft.value.trim().length > 0) ||
      slugDraft.value.trim() !== org.value.slug),
);
async function applyOrgName() {
  if (!org.value || !nameDirty.value) return;
  nameSaving.value = true;
  try {
    await $fetch("/api/auth/organization/update", {
      method: "POST",
      body: {
        organizationId: org.value.id,
        data: {
          name: nameDraft.value.trim(),
          ...(slugDraft.value.trim() !== org.value.slug
            ? { slug: slugDraft.value.trim() }
            : {}),
        },
      },
    });
    toast.success(t("orgs.settings.nameSaved"));
    // The org header/menus resolve from several SPA caches (org list,
    // per-slug context) that don't all invalidate together mid-session.
    // Better Auth's list endpoint already serves the new name, so a full
    // page reload rehydrates everything consistently.
    const newSlug = slugDraft.value.trim();
    setTimeout(
      () =>
        (window.location.href =
          window.location.origin + `/orgs/${newSlug}/settings`),
      600,
    );
  } catch (e) {
    toast.error((e as Error).message);
  } finally {
    nameSaving.value = false;
  }
}
function discardOrgName() {
  nameDraft.value = org.value?.name ?? "";
  slugDraft.value = org.value?.slug ?? "";
}

// ---------- general: head-of-org signature (claim-form export) ----------
const signature = ref<string | null>(null);
const sigSaving = ref(false);
const sigFile = ref<HTMLInputElement | null>(null);
onMounted(async () => {
  try {
    const r = await $fetch<OrgSignatureResponse>(
      `/api/orgs/${org.value!.id}/signature`,
    );
    signature.value = r.data;
  } catch {
    signature.value = null;
  }
});
async function uploadSignature(e: Event) {
  const f = (e.target as HTMLInputElement).files?.[0];
  if (!f) return;
  if (f.size > 1_000_000) {
    toast.error(t("orgs.settings.sigTooLarge"));
    return;
  }
  const dataUrl = await new Promise<string>((res, rej) => {
    const fr = new FileReader();
    fr.onload = () => res(String(fr.result));
    fr.onerror = rej;
    fr.readAsDataURL(f);
  });
  sigSaving.value = true;
  try {
    const r = await $fetch<OrgSignatureResponse>(
      `/api/orgs/${org.value!.id}/signature`,
      { method: "PUT", body: { data: dataUrl } },
    );
    signature.value = r.data;
    toast.success(t("orgs.settings.sigSaved"));
  } catch (e2) {
    toast.error((e2 as Error).message);
  } finally {
    sigSaving.value = false;
    if (sigFile.value) sigFile.value.value = "";
  }
}
async function removeSignature() {
  sigSaving.value = true;
  try {
    await $fetch(`/api/orgs/${org.value!.id}/signature`, {
      method: "PUT",
      body: { data: null },
    });
    signature.value = null;
  } catch (e) {
    toast.error((e as Error).message);
  } finally {
    sigSaving.value = false;
  }
}
const { confirmLeave: nameConfirmLeave, proceed: nameProceed } =
  useUnsavedLeaveGuard(nameDirty, nameSaving);

// ---------- general: visibility ----------
// Staged: clicking Public/Private only updates the local pick; the PUT fires
// from the shared SettingsSaveBar (save / discard / leave-guard below).
const visPick = ref<"public" | "private">("public");
const visSaving = ref(false);
watch(
  visibility,
  (v) => {
    if (v === "public" || v === "private") visPick.value = v;
  },
  { immediate: true },
);
const visDirty = computed(
  () =>
    !!visibility.value &&
    !visSaving.value &&
    visPick.value !== visibility.value,
);
async function applyVisibility() {
  if (!org.value) return;
  visSaving.value = true;
  try {
    await $fetch(`/api/orgs/${org.value.id}/visibility`, {
      method: "PUT",
      body: { visibility: visPick.value },
    });
    visibility.value = visPick.value;
    toast.success(t("orgs.settings.savedToast"));
  } catch (e) {
    toast.error((e as Error).message);
  } finally {
    visSaving.value = false;
  }
}
function discardVisibility() {
  visPick.value = visibility.value === "private" ? "private" : "public";
}
const { confirmLeave: visConfirmLeave, proceed: visProceed } =
  useUnsavedLeaveGuard(visDirty, visSaving);

// ---------- migration ----------
const unconfirmed = ref<CampaignPublic[]>([]);
async function loadUnconfirmed() {
  if (!org.value) return;
  try {
    const data = await listCampaigns();
    unconfirmed.value = data.organizations.filter(
      (c) => c.organizationId === org.value?.id && !c.visibilityConfirmed,
    );
  } catch {
    unconfirmed.value = [];
  }
}
async function confirmCampaign(
  c: CampaignPublic,
  v: "public" | "internal" | "private",
) {
  try {
    await $fetch(`/api/campaigns/${c.id}`, {
      method: "PUT",
      body: { visibility: v },
    });
    toast.success(t("orgs.migration.done"));
    await loadUnconfirmed();
  } catch (e) {
    toast.error((e as Error).message);
  }
}

// ---------- roles ----------
const customRoles = ref<
  { name: string; baseRole: string; permissions: string[] }[]
>([]);
const newRoleName = ref("");
const newRoleBase = ref("editor");
const newRolePerms = ref<string[]>([]);
const PERMISSION_CATALOG = [
  "campaign.create",
  "campaign.upload",
  "campaign.viewAll",
  "campaign.review",
  "campaign.export",
  "campaign.manage",
  "org.visibility.manage",
  "org.transfer.accept",
  "org.audit.view",
] as const;
const editingRole = ref<string | null>(null);
const editingPerms = ref<string[]>([]);
function togglePerm(list: string[], p: string) {
  const i = list.indexOf(p);
  if (i >= 0) list.splice(i, 1);
  else list.push(p);
}
async function saveRolePerms(name: string) {
  try {
    await $fetch(
      `/api/orgs/${org.value!.id}/roles/${encodeURIComponent(name)}`,
      { method: "PUT", body: { permissions: editingPerms.value } },
    );
    editingRole.value = null;
    await loadRoles();
    toast.success(t("settings.saved"));
  } catch (e) {
    toast.error((e as Error).message);
  }
}
async function loadRoles() {
  if (!org.value) return;
  try {
    const r = await $fetch<RolesResponse>(`/api/orgs/${org.value.id}/roles`);
    customRoles.value = r.roles;
  } catch {
    customRoles.value = [];
  }
}
async function addRole() {
  if (!org.value || !newRoleName.value.trim()) return;
  try {
    await $fetch(`/api/orgs/${org.value.id}/roles`, {
      method: "POST",
      body: {
        name: newRoleName.value.trim(),
        baseRole: newRoleBase.value,
        permissions: newRolePerms.value,
      },
    });
    newRoleName.value = "";
    await loadRoles();
  } catch (e) {
    toast.error((e as Error).message);
  }
}
async function deleteRole(name: string) {
  if (!org.value) return;
  try {
    await $fetch(
      `/api/orgs/${org.value.id}/roles/${encodeURIComponent(name)}`,
      {
        method: "DELETE",
      },
    );
    await loadRoles();
    await load();
  } catch (e) {
    toast.error((e as Error).message);
  }
}
function roleLabel(r: string): string {
  switch (r) {
    case "admin":
      return t("orgs.role.admin");
    case "editor":
      return t("orgs.role.editor");
    case "supervisor":
      return t("orgs.role.supervisor");
    case "viewer":
      return t("orgs.role.viewer");
    case "member":
      return t("orgs.role.member");
    default:
      return r;
  }
}

// ---------- transfers ----------
const transfers = ref<
  {
    id: number;
    campaign: string;
    incoming: boolean;
    fromOrg: string;
    toOrg: string;
  }[]
>([]);
async function loadTransfers() {
  if (!org.value) return;
  try {
    const tr = await $fetch<OrgTransfersResponse>(
      `/api/orgs/${org.value.id}/transfers`,
    );
    transfers.value = tr.transfers;
  } catch {
    transfers.value = [];
  }
}
async function acceptTransfer(id: number) {
  try {
    await $fetch(`/api/transfers/${id}/accept`, { method: "POST" });
    toast.success(t("orgs.transfer.accepted"));
    await loadTransfers();
  } catch (e) {
    toast.error((e as Error).message);
  }
}
async function cancelTransfer(id: number) {
  try {
    await $fetch(`/api/transfers/${id}`, { method: "DELETE" });
    await loadTransfers();
  } catch (e) {
    toast.error((e as Error).message);
  }
}

// ---------- audit ----------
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
  if (!org.value) return;
  auditLoading.value = true;
  try {
    const data = await $fetch<AuditResponse>("/api/audit", {
      query: { orgId: org.value.id },
    });
    auditLogs.value = data.logs;
  } catch {
    auditLogs.value = [];
  } finally {
    auditLoading.value = false;
  }
}

// ---------- danger ----------
async function onLeave() {
  if (!confirm(t("orgs.leaveConfirm"))) return;
  try {
    await leave();
    navigateTo("/", { replace: true });
  } catch (e) {
    toast.error(messageFromError(e, t("orgs.leave")));
  }
}
async function onDelete() {
  if (!confirm(t("orgs.deleteConfirm"))) return;
  try {
    await remove(org.value!.id);
    navigateTo("/", { replace: true });
  } catch (e) {
    toast.error(messageFromError(e, t("orgs.delete")));
  }
}

const sections = computed(() => [
  { key: "general", label: t("orgs.settings.general"), to: secUrl("general") },
  { key: "titles", label: t("titles.title"), to: secUrl("titles") },
  { key: "roles", label: t("orgs.customRoles.title"), to: secUrl("roles") },
  { key: "migration", label: t("orgs.migration.nav"), to: secUrl("migration") },
  { key: "transfers", label: t("orgs.transfer.nav"), to: secUrl("transfers") },
  { key: "audit", label: t("orgs.audit.title"), to: secUrl("audit") },
  { key: "danger", label: t("orgs.danger.title"), to: secUrl("danger") },
]);

onMounted(async () => {
  await load();
  if (notFound.value || !isPrivileged.value) return;
  await Promise.all([
    loadUnconfirmed(),
    loadRoles(),
    loadTransfers(),
    loadAudit(),
  ]);
});
</script>

<template>
  <div v-if="notFound" class="py-16 text-center text-sm text-muted-foreground">
    {{ t("orgs.notFound") }}
  </div>
  <div
    v-else-if="loading"
    class="py-16 text-center text-sm text-muted-foreground"
  >
    {{ t("settings.loading") }}
  </div>
  <div v-else-if="org && full && isPrivileged" class="flex flex-1 flex-col">
    <SettingsShell
      :title="t('orgs.tabs.settings')"
      :active="section"
      :sections="sections"
    >
      <!-- the org header sits in the content column, so the nav divider
           starts at the very top of the page -->
      <template #header>
        <OrgHeader
          :slug="org.slug"
          :name="org.name"
          :visibility="visibility"
          show-settings
        />
      </template>

      <!-- general -->
      <div v-if="section === 'general'" class="flex flex-col gap-4">
        <h3 class="text-base font-semibold">
          {{ t("orgs.settings.visibility") }}
        </h3>
        <p class="text-sm text-muted-foreground">
          {{ t("orgs.settings.visibilityDesc") }}
        </p>
        <div class="flex flex-wrap gap-2">
          <Button
            :variant="visPick === 'public' ? 'default' : 'outline'"
            size="sm"
            :disabled="visSaving"
            @click="visPick = 'public'"
            >{{ t("orgs.vis.public") }}</Button
          >
          <Button
            :variant="visPick === 'private' ? 'default' : 'outline'"
            size="sm"
            :disabled="visSaving"
            @click="visPick = 'private'"
            >{{ t("orgs.vis.private") }}</Button
          >
        </div>

        <!-- organization name + slug -->
        <div class="grid gap-4 sm:grid-cols-2">
          <div class="flex flex-col gap-1.5">
            <Label for="org-name">{{ t("orgs.settings.nameLabel") }}</Label>
            <Input
              id="org-name"
              v-model="nameDraft"
              :placeholder="t('orgs.namePlaceholder')"
            />
          </div>
          <div class="flex flex-col gap-1.5">
            <Label for="org-slug">{{ t("orgs.settings.slugLabel") }}</Label>
            <Input
              id="org-slug"
              v-model="slugDraft"
              :placeholder="t('orgs.slugPlaceholder')"
            />
            <p
              v-if="slugDraft && !slugValid"
              class="text-xs text-red-600 dark:text-red-400"
            >
              {{ t("orgs.slugHint") }}
            </p>
          </div>
        </div>

        <!-- head-of-org signature: stamped into the claim-form export -->
        <div class="flex flex-col gap-2">
          <Label>{{ t("orgs.settings.signatureLabel") }}</Label>
          <p class="text-xs text-muted-foreground">
            {{ t("orgs.settings.signatureDesc") }}
          </p>
          <div class="flex items-center gap-3">
            <img
              v-if="signature"
              :src="signature"
              alt="signature"
              class="h-16 rounded border bg-white px-2 py-1"
            />
            <span v-else class="text-xs text-muted-foreground">—</span>
            <input
              ref="sigFile"
              type="file"
              accept="image/png,image/jpeg"
              class="hidden"
              @change="uploadSignature"
            />
            <Button
              variant="outline"
              size="sm"
              :disabled="sigSaving"
              @click="sigFile?.click()"
            >
              {{ t("orgs.settings.sigUpload") }}
            </Button>
            <Button
              v-if="signature"
              variant="ghost"
              size="sm"
              :disabled="sigSaving"
              @click="removeSignature"
            >
              {{ t("orgs.remove") }}
            </Button>
          </div>
        </div>
        <SettingsSaveBar
          :dirty="nameDirty"
          :saving="nameSaving"
          @save="applyOrgName"
          @discard="discardOrgName"
        />
        <UnsavedLeaveDialog
          :open="nameConfirmLeave"
          :saving="nameSaving"
          @stay="nameConfirmLeave = false"
          @discard="
            () => {
              discardOrgName();
              nameProceed();
            }
          "
          @save="
            async () => {
              await applyOrgName();
              if (!nameDirty) nameProceed();
            }
          "
        />

        <SettingsSaveBar
          :dirty="visDirty"
          :saving="visSaving"
          @save="applyVisibility"
          @discard="discardVisibility"
        />
        <UnsavedLeaveDialog
          :open="visConfirmLeave"
          :saving="visSaving"
          @stay="visConfirmLeave = false"
          @discard="
            () => {
              discardVisibility();
              visProceed();
            }
          "
          @save="
            async () => {
              await applyVisibility();
              visProceed();
            }
          "
        />
      </div>

      <!-- roles -->
      <div v-else-if="section === 'titles'">
        <TitleManager owner-type="org" :org-id="org!.id" />
      </div>

      <div v-else-if="section === 'roles'" class="flex flex-col gap-3">
        <h3 class="text-base font-semibold">
          {{ t("orgs.customRoles.title") }}
        </h3>
        <p class="text-sm text-muted-foreground">
          {{ t("orgs.customRoles.desc") }}
        </p>
        <div
          v-for="r in customRoles"
          :key="r.name"
          class="flex flex-wrap items-center gap-2 rounded-md border bg-background px-3 py-2 text-sm"
        >
          <span class="font-medium">{{ r.name }}</span>
          <span
            v-for="p in r.permissions"
            :key="p"
            class="rounded-full border px-2 py-px text-[11px] text-muted-foreground"
            >{{ t(`perms.${p}`) }}</span
          >
          <Button
            v-if="editingRole !== r.name"
            variant="outline"
            size="sm"
            class="ml-auto"
            @click="
              editingRole = r.name;
              editingPerms = [...r.permissions];
            "
          >
            {{ t("titles.edit") }}
          </Button>
          <Button
            v-else
            variant="ghost"
            size="sm"
            class="ml-auto"
            @click="saveRolePerms(r.name)"
          />
          <Button
            v-if="editingRole === r.name"
            variant="ghost"
            size="sm"
            @click="editingRole = null"
          >
            {{ t("common.cancel") }}
          </Button>
          <Button variant="ghost" size="sm" @click="deleteRole(r.name)">
            {{ t("orgs.remove") }}
          </Button>
          <div
            v-if="editingRole === r.name"
            class="mt-2 flex flex-col gap-1 rounded-md border border-dashed p-2"
          >
            <div class="flex flex-wrap gap-x-4 gap-y-1.5">
              <label
                v-for="p in PERMISSION_CATALOG"
                :key="p"
                class="flex items-center gap-1.5 text-sm"
              >
                <input
                  type="checkbox"
                  class="size-4 accent-(--color-primary)"
                  :checked="editingPerms.includes(p)"
                  @change="togglePerm(editingPerms, p)"
                />
                {{ t(`perms.${p}`) }}
              </label>
            </div>
          </div>
        </div>

        <p v-if="!customRoles.length" class="text-xs text-muted-foreground">
          {{ t("orgs.customRoles.none") }}
        </p>
        <!-- permission checkboxes: new role -->
        <div class="flex flex-col gap-1.5">
          <div class="text-xs font-medium text-muted-foreground">
            {{ t("titles.permLabel") }}
          </div>
          <div class="flex flex-wrap gap-x-4 gap-y-1.5">
            <label
              v-for="p in PERMISSION_CATALOG"
              :key="p"
              class="flex items-center gap-1.5 text-sm"
            >
              <input
                type="checkbox"
                class="size-4 accent-(--color-primary)"
                :checked="newRolePerms.includes(p)"
                @change="togglePerm(newRolePerms, p)"
              />
              {{ t(`perms.${p}`) }}
            </label>
          </div>
        </div>
        <form class="flex flex-wrap gap-2" @submit.prevent="addRole">
          <Input
            v-model="newRoleName"
            :placeholder="t('orgs.customRoles.namePlaceholder')"
            class="w-40"
          />
          <select
            v-model="newRoleBase"
            class="h-9 rounded-md border bg-background px-3 text-sm"
          >
            <option
              v-for="b in ['admin', 'editor', 'supervisor', 'viewer', 'member']"
              :key="b"
              :value="b"
            >
              {{ roleLabel(b) }}
            </option>
          </select>
          <Button
            type="submit"
            variant="outline"
            :disabled="!newRoleName.trim()"
          >
            {{ t("home.collab.add") }}
          </Button>
        </form>
      </div>

      <!-- migration -->
      <div v-else-if="section === 'migration'" class="flex flex-col gap-3">
        <h3 class="text-base font-semibold">
          {{ t("orgs.migration.title") }} ({{ unconfirmed.length }})
        </h3>
        <p class="text-sm text-muted-foreground">
          {{ t("orgs.migration.desc") }}
        </p>
        <p v-if="!unconfirmed.length" class="text-sm text-muted-foreground">
          {{ t("orgs.migration.none") }}
        </p>
        <div
          v-for="c in unconfirmed"
          :key="c.id"
          class="flex flex-wrap items-center gap-2 rounded-md border bg-background px-3 py-2 text-sm"
        >
          <span class="min-w-0 flex-1 truncate font-medium">{{
            c.name || c.expectedTitle
          }}</span>
          <div class="flex gap-1">
            <Button
              v-for="v in ['internal', 'public', 'private'] as const"
              :key="v"
              variant="outline"
              size="sm"
              @click="confirmCampaign(c, v)"
            >
              {{ t(`home.settings.vis.${v}`) }}
            </Button>
          </div>
        </div>
      </div>

      <!-- transfers -->
      <div v-else-if="section === 'transfers'" class="flex flex-col gap-3">
        <h3 class="text-base font-semibold">{{ t("orgs.transfer.title") }}</h3>
        <p v-if="!transfers.length" class="text-sm text-muted-foreground">
          {{ t("orgs.transfer.none") }}
        </p>
        <div
          v-for="tr in transfers"
          :key="tr.id"
          class="flex flex-wrap items-center gap-2 rounded-md border bg-background px-3 py-2 text-sm"
        >
          <Icon
            :spec="tr.incoming ? 'ArrowDownLeft' : 'ArrowUpRight'"
            :size="14"
            class="text-muted-foreground"
          />
          <span class="min-w-0 flex-1 truncate font-medium">{{
            tr.campaign
          }}</span>
          <span class="text-xs text-muted-foreground"
            >{{ tr.fromOrg }} → {{ tr.toOrg }}</span
          >
          <Button v-if="tr.incoming" size="sm" @click="acceptTransfer(tr.id)">
            {{ t("orgs.transfer.accept") }}
          </Button>
          <Button variant="ghost" size="sm" @click="cancelTransfer(tr.id)">
            {{ t("orgs.transfer.reject") }}
          </Button>
        </div>
      </div>

      <!-- audit -->
      <div v-else-if="section === 'audit'" class="flex flex-col gap-1">
        <h3 class="mb-2 text-base font-semibold">
          {{ t("orgs.audit.title") }}
        </h3>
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
          <span class="w-36 shrink-0 text-muted-foreground">
            {{ new Date(l.createdAt).toLocaleString() }}
          </span>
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

      <!-- danger -->
      <div
        v-else-if="section === 'danger'"
        class="flex flex-col gap-4 rounded-lg border border-destructive/40 p-4"
      >
        <h3 class="text-base font-semibold text-destructive">
          {{ t("orgs.danger.title") }}
        </h3>
        <div class="flex flex-wrap gap-2">
          <Button
            v-if="myRole !== 'owner'"
            variant="outline"
            size="sm"
            @click="onLeave"
          >
            {{ t("orgs.leave") }}
          </Button>
          <Button variant="destructive" size="sm" @click="onDelete">
            {{ t("orgs.delete") }}
          </Button>
        </div>
      </div>
    </SettingsShell>
  </div>
  <div v-else-if="org" class="py-16 text-center text-sm text-muted-foreground">
    {{ t("orgs.settings.ownersOnly") }}
  </div>
</template>
