<script setup lang="ts">
import type { ProviderId } from "~/composables/useAuth";
import { isValidUsername, USERNAME_MAX } from "#shared/username";

definePageMeta({ layout: "auth", middleware: "guest" });

// Combined sign-in / sign-up. ONE field takes a username or an e-mail.
// Nothing is validated while typing: pressing the button looks the
// identifier up and unfolds the form — the password step for an existing
// account, the registration fields for a new one. A second press submits.
const { t } = useI18n();
const route = useRoute();
const { signInEmail, signUpEmail, signInSocial, loginWithPasskey } = useAuth();
const { list: providerList } = useOAuthProviders();

type Mode = "start" | "known" | "new";
const identifier = ref("");
/** Shown only after the button has been pressed at least once. */
const showPassword = ref(false);
const username = ref("");
const email = ref("");
const password = ref("");
const confirmPassword = ref("");
const mode = ref<Mode>("start");
const busy = ref(false);
/** One line under the form, set when a press fails — cleared on next press. */
const error = ref("");

const isEmail = computed(() => identifier.value.includes("@"));
const needsEmail = computed(() => mode.value === "new" && !isEmail.value);
/** The password <Input>. A template ref on a component yields its instance,
 *  not the element — reach the native <input> through $el to focus it. */
const passwordRef = ref<{ $el?: HTMLInputElement } | null>(null);

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PASSWORD_MIN = 8;

function redirectTarget(): string {
  const r = route.query.redirect;
  return typeof r === "string" && r.startsWith("/") ? r : "/";
}

/** Ask the server whether this identifier has an account. */
async function lookup(q: string): Promise<"known" | "new" | "error"> {
  try {
    const r = await $fetch<{ exists: boolean }>("/api/auth/identity/lookup", {
      query: { q },
    });
    return r.exists ? "known" : "new";
  } catch {
    return "error";
  }
}

async function onSubmit() {
  if (busy.value) return;
  error.value = "";
  const id = identifier.value.trim();
  if (!id) {
    error.value = t("auth.combined.needIdentifier");
    return;
  }

  // Step 1 — first press: decide sign-in vs sign-up, then unfold the form.
  if (!showPassword.value) {
    busy.value = true;
    try {
      const found = await lookup(id);
      if (found === "error") {
        error.value = t("auth.login.failed");
        return;
      }
      mode.value = found;
      showPassword.value = true;
      // Two passwords are needed to register; the fields appear empty.
      if (found === "new") {
        password.value = "";
        confirmPassword.value = "";
      }
    } finally {
      busy.value = false;
    }
    // Focus only once the field is enabled — a disabled input cannot take focus.
    await nextTick();
    passwordRef.value?.$el?.focus();
    return;
  }

  // Step 2 — second press: validate everything at once, then submit.
  busy.value = true;
  try {
    if (mode.value === "new") {
      if (!isValidUsername(username.value.trim())) {
        error.value = t("auth.register.nameInvalid");
        return;
      }
      const mail = isEmail.value ? id : email.value.trim();
      if (!isEmail.value && !EMAIL_RE.test(mail)) {
        error.value = t("auth.register.emailInvalid");
        return;
      }
      if (password.value.length < PASSWORD_MIN) {
        error.value = t("auth.register.passwordTooShort");
        return;
      }
      if (password.value !== confirmPassword.value) {
        error.value = t("auth.register.passwordMismatch");
        return;
      }
      await signUpEmail(username.value.trim(), mail, password.value);
    } else {
      if (!password.value) {
        error.value = t("auth.login.needPassword");
        return;
      }
      await signInEmail(id, password.value);
    }
    await navigateTo(redirectTarget());
  } catch (e) {
    error.value = messageFromError(e, t("auth.login.failed"));
  } finally {
    busy.value = false;
  }
}

// A different identifier means a different account — start over.
watch(identifier, () => {
  showPassword.value = false;
  mode.value = "start";
  error.value = "";
});

async function onOAuth(provider: ProviderId) {
  try {
    // Continue to the originally requested page after the OAuth round-trip.
    await signInSocial(provider, redirectTarget());
  } catch (e) {
    toast.error(messageFromError(e, t("auth.oauth.failed")));
  }
}

async function onPasskey() {
  try {
    await loginWithPasskey();
    navigateTo(redirectTarget(), { replace: true });
  } catch (e) {
    // WebAuthn requires a secure context (https or localhost) and browser
    // support — surface the browser/lib message directly.
    toast.error(messageFromError(e, t("auth.passkey.failed")));
  }
}
</script>

<template>
  <Card>
    <CardHeader>
      <CardTitle>{{ t("auth.login.title") }}</CardTitle>
    </CardHeader>
    <CardContent>
      <form class="flex flex-col gap-4" @submit.prevent="onSubmit">
        <div class="flex flex-col gap-2">
          <Label for="identifier">{{
            t("auth.combined.identifierLabel")
          }}</Label>
          <Input
            id="identifier"
            v-model="identifier"
            :placeholder="t('auth.combined.identifierPh')"
            autocomplete="username"
            :disabled="busy"
          />
        </div>

        <template v-if="showPassword">
          <div v-if="mode === 'new'" class="flex flex-col gap-2">
            <Label for="username">{{ t("auth.register.nameLabel") }}</Label>
            <Input
              id="username"
              v-model="username"
              :placeholder="t('auth.register.namePlaceholder')"
              autocomplete="username"
              :maxlength="USERNAME_MAX"
              :disabled="busy"
            />
          </div>

          <div v-if="needsEmail" class="flex flex-col gap-2">
            <Label for="email">{{ t("auth.register.emailLabel") }}</Label>
            <Input
              id="email"
              v-model="email"
              type="email"
              placeholder="you@example.com"
              autocomplete="email"
              :disabled="busy"
            />
          </div>

          <div class="flex flex-col gap-2">
            <Label for="password">{{
              mode === "new"
                ? t("auth.register.passwordLabel")
                : t("auth.login.passwordLabel")
            }}</Label>
            <Input
              id="password"
              ref="passwordRef"
              v-model="password"
              type="password"
              placeholder="••••••••"
              :autocomplete="
                mode === 'new' ? 'new-password' : 'current-password'
              "
              :disabled="busy"
            />
          </div>

          <div v-if="mode === 'new'" class="flex flex-col gap-2">
            <Label for="confirm">{{ t("auth.register.confirmLabel") }}</Label>
            <Input
              id="confirm"
              v-model="confirmPassword"
              type="password"
              placeholder="••••••••"
              autocomplete="new-password"
              :disabled="busy"
            />
          </div>
        </template>

        <p v-if="error" class="text-xs text-red-600">{{ error }}</p>

        <Button type="submit" class="mt-1">
          <Icon
            v-if="busy"
            spec="LoaderCircle"
            :size="16"
            class="animate-spin"
          />
          {{
            mode === "new"
              ? t("auth.combined.createAndSignIn")
              : t("auth.login.submit")
          }}
        </Button>

        <template v-if="providerList.length">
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

        <Button type="button" variant="outline" @click="onPasskey">
          <Icon spec="Fingerprint" :size="16" />
          {{ t("auth.passkey.login") }}
        </Button>
      </form>
    </CardContent>
    <CardFooter
      class="justify-center text-center text-xs text-muted-foreground"
    >
      {{ t("auth.combined.desc") }}
    </CardFooter>
  </Card>
</template>
