<script setup lang="ts">
import type { ProviderId } from "~/composables/useAuth";
import { isValidUsername, USERNAME_MAX } from "#shared/username";

definePageMeta({ layout: "auth", middleware: "guest" });

// Combined sign-in / sign-up. ONE field takes a username or an e-mail.
// Nothing is validated while typing: pressing the button looks the
// identifier up and unfolds the form — the password step for an existing
// account, the registration fields for a new one. A second press submits.
//
// The registration step is a server-side state: once the identifier turns
// out to be new, the server remembers it (a signed cookie, 30 min) and the
// field that holds it is locked. The form then only collects what is still
// missing — the e-mail or the username, and a password — and signs up
// through /identity/signup, which takes the identifier from that state.
const { t } = useI18n();
const route = useRoute();
const { refreshUser, signInSocial, loginWithPasskey } = useAuth();
const { list: providerList } = useOAuthProviders();

type Mode = "start" | "known" | "new";
type Intent = { kind: "username" | "email"; identifier: string };
const identifier = ref("");
/** Shown only after the button has been pressed at least once. */
const step = ref<Mode>("start");
/** The registration step the server has on record (null outside it). */
const intent = ref<Intent | null>(null);
const username = ref("");
const email = ref("");
const password = ref("");
const confirmPassword = ref("");
const busy = ref(false);
/** One line under the form, set when a press fails — cleared on next press. */
const error = ref("");

/** What the locked identifier is, in either step. */
const kind = computed<"username" | "email">(() =>
  intent.value
    ? intent.value.kind
    : identifier.value.includes("@")
      ? "email"
      : "username",
);
const isUsername = computed(() => kind.value === "username");
const passwordRef = ref<{ $el?: HTMLInputElement } | null>(null);
const identifierRef = ref<{ $el?: HTMLInputElement } | null>(null);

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

async function focusPassword() {
  // Focus only once the field is enabled — a disabled input cannot take focus.
  await nextTick();
  passwordRef.value?.$el?.focus();
}

/** Leave the second step: forget a registration the server remembers, keep what was typed. */
async function back() {
  error.value = "";
  step.value = "start";
  password.value = "";
  confirmPassword.value = "";
  if (intent.value) {
    intent.value = null;
    await $fetch("/api/auth/identity/signup-cancel", {
      method: "POST",
      body: {},
    }).catch(() => {});
  }
  await nextTick();
  identifierRef.value?.$el?.focus();
}

// A reload in the middle of registering lands back in that step.
onMounted(async () => {
  try {
    const r = await $fetch<{ intent: Intent | null }>(
      "/api/auth/identity/signup-intent",
    );
    if (!r.intent) return;
    identifier.value = r.intent.identifier;
    intent.value = r.intent;
    step.value = "new";
  } catch {
    // no step to resume
  }
});

async function onSubmit() {
  if (busy.value) return;
  error.value = "";
  const id = identifier.value.trim();

  // Step 1 — first press: decide sign-in vs sign-up, then unfold the form.
  if (step.value === "start") {
    if (!id) {
      error.value = t("auth.combined.needIdentifier");
      return;
    }
    busy.value = true;
    try {
      const found = await lookup(id);
      if (found === "error") {
        error.value = t("auth.login.failed");
        return;
      }
      if (found === "new") {
        const r = await $fetch<{ intent: Intent }>(
          "/api/auth/identity/signup-intent",
          { method: "POST", body: { identifier: id } },
        );
        intent.value = r.intent;
        identifier.value = r.intent.identifier;
      }
      step.value = found;
      password.value = "";
      confirmPassword.value = "";
    } catch (e) {
      error.value = messageFromError(e, t("auth.login.failed"));
      return;
    } finally {
      busy.value = false;
    }
    await focusPassword();
    return;
  }

  // Step 2 — second press: validate everything at once, then submit.
  busy.value = true;
  try {
    if (step.value === "new") {
      if (!intent.value) {
        // the step expired on the server — start over
        await back();
        return;
      }
      if (isUsername.value && !EMAIL_RE.test(email.value.trim())) {
        error.value = t("auth.register.emailInvalid");
        return;
      }
      if (!isUsername.value && !isValidUsername(username.value.trim())) {
        error.value = t("auth.register.nameInvalid");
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
      await $fetch("/api/auth/identity/signup", {
        method: "POST",
        body: {
          username: isUsername.value ? undefined : username.value.trim(),
          email: isUsername.value ? email.value.trim() : undefined,
          password: password.value,
        },
      });
      intent.value = null;
      await refreshUser();
    } else {
      if (!password.value) {
        error.value = t("auth.login.needPassword");
        return;
      }
      const { signInEmail } = useAuth();
      await signInEmail(id, password.value);
    }
    await continueTo(redirectTarget());
  } catch (e) {
    error.value = messageFromError(e, t("auth.login.failed"));
    if (/sign-up step has expired/i.test(error.value)) await back();
  } finally {
    busy.value = false;
  }
}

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
    void continueTo(redirectTarget());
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
        <!-- step 1: "username or e-mail". Step 2: the label says which one it
             turned out to be, and the field is locked — "back" unlocks it. -->
        <div class="flex flex-col gap-2">
          <Label for="identifier">{{
            step === "start"
              ? t("auth.combined.identifierLabel")
              : isUsername
                ? t("auth.register.nameLabel")
                : t("auth.register.emailLabel")
          }}</Label>
          <Input
            id="identifier"
            ref="identifierRef"
            v-model="identifier"
            :placeholder="t('auth.combined.identifierPh')"
            autocomplete="username"
            :disabled="busy || step !== 'start'"
          />
        </div>

        <template v-if="step !== 'start'">
          <!-- registering: only the half the identifier did not supply -->
          <div v-if="step === 'new' && isUsername" class="flex flex-col gap-2">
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
          <div v-if="step === 'new' && !isUsername" class="flex flex-col gap-2">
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

          <div class="flex flex-col gap-2">
            <Label for="password">{{
              step === "new"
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
                step === 'new' ? 'new-password' : 'current-password'
              "
              :disabled="busy"
            />
          </div>

          <div v-if="step === 'new'" class="flex flex-col gap-2">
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
            step === "new"
              ? t("auth.combined.createAndSignIn")
              : t("auth.login.submit")
          }}
        </Button>
        <Button
          v-if="step !== 'start'"
          type="button"
          variant="ghost"
          :disabled="busy"
          @click="back"
        >
          <Icon spec="ArrowLeft" :size="16" />
          {{ t("auth.combined.back") }}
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
