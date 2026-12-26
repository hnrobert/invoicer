<script setup lang="ts">
// OAuth consent — where an MCP client's browser sign-in lands once the user
// is signed in: "«Client» asks to act as you". The form posts the request
// back to the server untouched, with the decision.
definePageMeta({ layout: "auth" });
const { t } = useI18n();
const route = useRoute();
const { user } = useAuth();

const clientName = ref("");
const error = ref("");
const errorDetail = ref("");
onMounted(async () => {
  const clientId = route.query.client_id;
  error.value = typeof route.query.error === "string" ? route.query.error : "";
  errorDetail.value =
    typeof route.query.error_description === "string"
      ? route.query.error_description
      : "";
  if (error.value || typeof clientId !== "string") return;
  try {
    const r = await $fetch<{ name: string }>("/api/oauth/client", {
      query: { client_id: clientId },
    });
    clientName.value = r.name;
  } catch {
    error.value = "invalid_request";
  }
});

/** The request's parameters, as the form sends them back. */
const FIELDS = [
  "response_type",
  "client_id",
  "redirect_uri",
  "code_challenge",
  "code_challenge_method",
  "scope",
  "state",
  "resource",
];
const params = computed(() =>
  Object.fromEntries(
    FIELDS.filter((k) => typeof route.query[k] === "string").map((k) => [
      k,
      route.query[k],
    ]),
  ),
);
useHead({
  title: () => t("oauthConsent.title", { name: clientName.value || "" }),
});

const PERMISSIONS = [
  "oauthConsent.perm.campaigns",
  "oauthConsent.perm.files",
  "oauthConsent.perm.items",
  "oauthConsent.perm.review",
];
const errorText = computed(() =>
  error.value === "access_denied"
    ? t("oauthConsent.errors.denied")
    : t("oauthConsent.errors.invalid"),
);
</script>

<template>
  <div
    class="flex flex-col gap-4 rounded-lg border bg-background p-6 shadow-sm"
  >
    <template v-if="error">
      <h1 class="text-base font-semibold">{{ errorText }}</h1>
      <p v-if="errorDetail" class="text-xs text-muted-foreground">
        {{ errorDetail }}
      </p>
      <NuxtLink to="/" class="text-sm underline underline-offset-2">{{
        t("oauthConsent.back")
      }}</NuxtLink>
    </template>

    <template v-else>
      <p v-if="user" class="text-xs text-muted-foreground">
        {{
          t("oauthConsent.signedInAs", { name: user.displayName || user.name })
        }}
      </p>
      <h1 class="text-base font-semibold">
        {{
          t("oauthConsent.title", {
            name: clientName || t("oauthConsent.unknownClient"),
          })
        }}
      </h1>
      <p class="text-sm text-muted-foreground">{{ t("oauthConsent.lead") }}</p>
      <ul class="list-disc space-y-1 pl-5 text-sm">
        <li v-for="p in PERMISSIONS" :key="p">{{ t(p) }}</li>
      </ul>
      <p class="text-xs text-muted-foreground">{{ t("oauthConsent.note") }}</p>
      <form method="post" action="/oauth/authorize" class="flex gap-2">
        <input
          v-for="(value, key) in params"
          :key="key"
          type="hidden"
          :name="key"
          :value="value"
        />
        <Button
          type="submit"
          name="decision"
          value="deny"
          variant="outline"
          class="flex-1"
        >
          {{ t("oauthConsent.deny") }}
        </Button>
        <Button type="submit" name="decision" value="allow" class="flex-1">
          {{ t("oauthConsent.allow") }}
        </Button>
      </form>
    </template>
  </div>
</template>
