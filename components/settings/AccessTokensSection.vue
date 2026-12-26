<script setup lang="ts">
/**
 * Settings → 访问令牌: personal access tokens for scripts and AI clients.
 * The secret of a new token is shown once, in a dialog, and never again —
 * only its hash is stored.
 */
import type { AccessTokenPublic } from "#shared/api";

const { t } = useI18n();
const tokens = ref<AccessTokenPublic[]>([]);
const loading = ref(true);
const name = ref("");
const days = ref<"30" | "90" | "365" | "0">("90");
const busy = ref(false);
const created = ref<{ name: string; secret: string } | null>(null);

async function load() {
  loading.value = true;
  try {
    const r = await $fetch<{ tokens: AccessTokenPublic[] }>(
      "/api/account/tokens",
    );
    tokens.value = r.tokens;
  } catch (e) {
    toast.error((e as Error).message);
  } finally {
    loading.value = false;
  }
}
async function create() {
  const n = name.value.trim();
  if (!n || busy.value) return;
  busy.value = true;
  try {
    const r = await $fetch<{ token: AccessTokenPublic; secret: string }>(
      "/api/account/tokens",
      {
        method: "POST",
        body: {
          name: n,
          expiresInDays: days.value === "0" ? null : Number(days.value),
        },
      },
    );
    created.value = { name: r.token.name, secret: r.secret };
    name.value = "";
    await load();
  } catch (e) {
    toast.error((e as Error).message);
  } finally {
    busy.value = false;
  }
}
async function revoke(id: number) {
  if (!confirm(t("account.tokens.revokeConfirm"))) return;
  try {
    await $fetch(`/api/account/tokens/${id}`, { method: "DELETE" });
    await load();
  } catch (e) {
    toast.error((e as Error).message);
  }
}
async function copySecret() {
  if (!created.value) return;
  await navigator.clipboard.writeText(created.value.secret);
  toast.success(t("account.tokens.copied"));
}
const fmtDate = (iso: string): string =>
  new Date(iso).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });

onMounted(load);
</script>

<template>
  <div class="flex flex-col gap-4">
    <div>
      <h3 class="text-base font-semibold">{{ t("account.tokens.title") }}</h3>
      <p class="text-sm text-muted-foreground">
        {{ t("account.tokens.desc") }}
      </p>
    </div>

    <form class="flex flex-wrap items-end gap-2" @submit.prevent="create">
      <label class="flex min-w-56 flex-col gap-1 text-xs">
        {{ t("account.tokens.name") }}
        <Input
          v-model="name"
          required
          :placeholder="t('account.tokens.namePh')"
        />
      </label>
      <label class="flex flex-col gap-1 text-xs">
        {{ t("account.tokens.expiry") }}
        <select
          v-model="days"
          class="h-9 rounded-md border bg-background px-2 text-sm"
        >
          <option
            v-for="d in ['30', '90', '365', '0'] as const"
            :key="d"
            :value="d"
          >
            {{
              d === "0"
                ? t("account.tokens.neverExpires")
                : t("account.tokens.days", { n: d })
            }}
          </option>
        </select>
      </label>
      <Button type="submit" :disabled="busy || !name.trim()">
        <Icon spec="Plus" :size="14" />
        {{ t("account.tokens.create") }}
      </Button>
    </form>

    <div class="flex flex-col gap-2">
      <div
        v-for="tk in tokens"
        :key="tk.id"
        class="flex items-center gap-3 rounded-lg border p-3"
      >
        <Icon spec="KeyRound" :size="18" class="text-muted-foreground" />
        <div class="min-w-0 flex-1">
          <div class="truncate text-sm font-medium">
            {{ tk.name }}
            <span class="font-mono text-xs text-muted-foreground"
              >{{ tk.prefix }}…</span
            >
          </div>
          <div class="text-xs text-muted-foreground">
            {{ t("account.tokens.lastUsed") }}
            {{
              tk.lastUsedAt ? fmtDate(tk.lastUsedAt) : t("account.tokens.never")
            }}
            <span v-if="tk.expiresAt"
              >· {{ t("account.tokens.expiresOn") }}
              {{ fmtDate(tk.expiresAt) }}</span
            >
          </div>
        </div>
        <Button variant="ghost" size="sm" @click="revoke(tk.id)">
          {{ t("account.tokens.revoke") }}
        </Button>
      </div>
      <p
        v-if="!loading && !tokens.length"
        class="text-xs text-muted-foreground"
      >
        {{ t("account.tokens.none") }}
      </p>
    </div>

    <!-- the one time the secret is shown -->
    <Dialog
      :open="created != null"
      @update:open="
        (v) => {
          if (!v) created = null;
        }
      "
    >
      <DialogContent class="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{{ t("account.tokens.createdTitle") }}</DialogTitle>
          <DialogDescription>{{
            t("account.tokens.createdDesc", { name: created?.name })
          }}</DialogDescription>
        </DialogHeader>
        <code
          class="block max-h-24 overflow-auto break-all rounded bg-muted p-3 font-mono text-xs"
          >{{ created?.secret }}</code
        >
        <DialogFooter>
          <Button variant="outline" size="sm" @click="created = null">
            {{ t("common.close") }}
          </Button>
          <Button size="sm" @click="copySecret">
            {{ t("account.tokens.copy") }}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>
</template>
