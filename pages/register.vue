<script setup lang="ts">
import type { ProviderId } from "~/composables/useAuth";
import { USERNAME_RE, USERNAME_MIN, USERNAME_MAX } from "#shared/username";

definePageMeta({ layout: "auth", middleware: "guest" });

const { t } = useI18n();
const { signUpEmail, signInSocial } = useAuth();
const { list: providerList } = useOAuthProviders();
const route = useRoute();

// ?gh=<token>: the visitor arrived from "Sign in with GitHub" with a GitHub
// account that is not registered here. GitHub only proved WHO they are on
// GitHub — its e-mail is never used — so they finish this normal sign-up form
// (own username / e-mail / password) and the GitHub account is linked to the
// new account on submit.
const ghToken = computed(() => {
  const v = route.query.gh;
  return typeof v === "string" && /^[A-Za-z0-9_-]{16,80}$/.test(v) ? v : "";
});
const withGithub = computed(() => ghToken.value.length > 0);

const name = ref("");
const email = ref("");
const password = ref("");
const confirm = ref("");
const loading = ref(false);

async function onSubmit() {
  if (password.value !== confirm.value) {
    toast.error(t("auth.register.passwordMismatch"));
    return;
  }
  if (!USERNAME_RE.test(name.value.trim())) {
    toast.error(t("auth.register.nameInvalid"));
    return;
  }
  loading.value = true;
  try {
    if (withGithub.value) {
      // Sign up AND link the parked GitHub identity in one step (the server
      // consumes the single-use token, creates the account with the details
      // typed here, links GitHub, and signs the user in).
      await $fetch("/api/auth/identity/signup-social", {
        method: "POST",
        body: {
          token: ghToken.value,
          name: name.value.trim(),
          email: email.value.trim(),
          password: password.value,
        },
      });
      await refreshUserAfterGithub();
    } else {
      await signUpEmail(name.value.trim(), email.value.trim(), password.value);
    }
    await navigateTo("/");
  } catch (e) {
    toast.error(messageFromError(e, t("auth.register.failed")));
  } finally {
    loading.value = false;
  }
}
/** The signup-github endpoint sets the session cookie itself — re-read it. */
async function refreshUserAfterGithub() {
  await useAuth().refreshUser();
}

async function onOAuth(provider: ProviderId) {
  try {
    await signInSocial(provider);
  } catch (e) {
    toast.error(messageFromError(e, t("auth.oauth.failed")));
  }
}
</script>

<template>
  <Card>
    <CardHeader>
      <CardTitle>{{ t("auth.register.title") }}</CardTitle>
      <CardDescription>{{ t("auth.register.desc") }}</CardDescription>
    </CardHeader>
    <CardContent>
      <form class="flex flex-col gap-4" @submit.prevent="onSubmit">
        <div
          v-if="withGithub"
          class="flex items-start gap-2 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm"
        >
          <Icon spec="Github" :size="16" class="mt-0.5 shrink-0" />
          <span>{{ t("auth.register.githubLinked") }}</span>
        </div>
        <div class="flex flex-col gap-2">
          <Label for="name">{{ t("auth.register.nameLabel") }}</Label>
          <!-- Chromium compiles pattern= with the regex v flag, where a
               literal trailing "-" inside a class is invalid (parsed as the
               set-difference operator) — it MUST stay escaped as \-. -->
          <Input
            id="name"
            v-model="name"
            :placeholder="t('auth.register.namePlaceholder')"
            autocomplete="username"
            :maxlength="USERNAME_MAX"
            :minlength="USERNAME_MIN"
            pattern="[A-Za-z][A-Za-z0-9_\-]{2,38}"
            :title="t('auth.register.nameHint')"
            required
            :disabled="loading"
          />
          <p class="text-xs text-muted-foreground">
            {{ t("auth.register.nameHint") }}
          </p>
        </div>
        <div class="flex flex-col gap-2">
          <Label for="email">{{ t("auth.register.emailLabel") }}</Label>
          <Input
            id="email"
            v-model="email"
            type="email"
            placeholder="you@example.com"
            autocomplete="email"
            :disabled="loading"
          />
        </div>
        <div class="flex flex-col gap-2">
          <Label for="password">{{ t("auth.register.passwordLabel") }}</Label>
          <Input
            id="password"
            v-model="password"
            type="password"
            :placeholder="t('auth.register.passwordHint')"
            autocomplete="new-password"
            :disabled="loading"
          />
        </div>
        <div class="flex flex-col gap-2">
          <Label for="confirm">{{ t("auth.register.confirmLabel") }}</Label>
          <Input
            id="confirm"
            v-model="confirm"
            type="password"
            placeholder="••••••••"
            autocomplete="new-password"
            :disabled="loading"
          />
        </div>
        <Button type="submit" :disabled="loading" class="mt-1">
          {{
            loading ? t("auth.register.submitting") : t("auth.register.submit")
          }}
        </Button>

        <template v-if="providerList.length && !withGithub">
          <div class="relative my-1">
            <div class="absolute inset-0 flex items-center">
              <span class="w-full border-t" />
            </div>
            <div class="relative flex justify-center text-xs uppercase">
              <span class="bg-card px-2 text-muted-foreground">{{
                t("auth.oauth.or")
              }}</span>
            </div>
          </div>
          <Button
            v-for="provider in providerList"
            :key="provider"
            type="button"
            variant="outline"
            @click="onOAuth(provider)"
          >
            <Icon
              :spec="provider === 'github' ? 'Github' : 'MessageCircle'"
              :size="16"
            />
            {{
              provider === "github"
                ? t("auth.oauth.github")
                : t("auth.oauth.wechat")
            }}
          </Button>
        </template>
      </form>
    </CardContent>
    <CardFooter class="justify-center text-sm text-muted-foreground">
      {{ t("auth.register.haveAccount") }}
      <NuxtLink
        to="/login"
        class="ml-1 font-medium text-foreground underline hover:opacity-70"
        >{{ t("auth.register.loginLink") }}</NuxtLink
      >
    </CardFooter>
  </Card>
</template>
