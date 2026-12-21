<script setup lang="ts">
import type { ProviderId } from "~/composables/useAuth";
import { isValidUsername, USERNAME_MAX } from "#shared/username";

definePageMeta({ layout: "auth", middleware: "guest" });

// Combined sign-in / sign-up. ONE field takes a username or an e-mail; the
// lookup endpoint says whether an account exists, and the form unfolds into
// either the password step or the full registration — nobody has to know in
// advance whether they have an account.
const { t } = useI18n();
const route = useRoute();
const { signInEmail, signUpEmail, signInSocial, loginWithPasskey } = useAuth();
const { list: providerList } = useOAuthProviders();

type Mode = "idle" | "known" | "new";
const identifier = ref("");
/** Only asked when registering with a username (a username is not an address). */
const email = ref("");
/** Username, asked when registering. */
const username = ref("");
const password = ref("");
const confirmPassword = ref("");
const mode = ref<Mode>("idle");
const checking = ref(false);
const loading = ref(false);

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const isEmail = computed(() => identifier.value.includes("@"));
/** Registering: e-mail and username are both separate required fields. */
const needsEmail = computed(() => mode.value === "new" && !isEmail.value);
const needsName = computed(() => mode.value === "new");
/** The address an account is created under. */
const newAccountEmail = computed(() =>
  isEmail.value ? identifier.value.trim() : email.value.trim(),
);
/** The username an account is created under — always typed, never derived
 *  from the e-mail (the derived form could be too short / empty / start with
 *  a digit, and the user could not tell why sign-up was refused). */
const signUpName = computed(() => username.value.trim());
const usernameProblem = computed(() => {
  if (!needsName.value || !username.value) return "";
  return isValidUsername(username.value.trim())
    ? ""
    : t("auth.register.nameInvalid");
});

const canSubmit = computed(() => {
  if (!identifier.value.trim() || loading.value) return false;
  if (mode.value === "new")
    return (
      isValidUsername(signUpName.value) &&
      password.value.length >= 8 &&
      password.value === confirmPassword.value &&
      (!needsEmail.value || EMAIL_RE.test(email.value.trim()))
    );
  return password.value.length > 0;
});

function redirectTarget(): string {
  const r = route.query.redirect;
  return typeof r === "string" && r.startsWith("/") ? r : "/";
}

/** Ask the server whether this identifier has an account. */
async function resolve() {
  const q = identifier.value.trim();
  if (!q) return;
  checking.value = true;
  try {
    const r = await $fetch<{ exists: boolean }>("/api/auth/identity/lookup", {
      query: { q },
    });
    mode.value = r.exists ? "known" : "new";
  } catch {
    mode.value = "idle"; // lookup unavailable — let the submit error speak
  } finally {
    checking.value = false;
  }
}

// Re-resolve whenever the identifier changes (debounced), so the form
// reflects what will happen before the user presses the button.
let timer: ReturnType<typeof setTimeout> | null = null;
watch(identifier, (v) => {
  const was = v.trim();
  mode.value = "idle";
  if (timer) clearTimeout(timer);
  if (!was) return;
  // Look-up must accept ANY existing name — the sign-up rule (3+ chars,
  // letter first) is not retroactive, and older accounts may not satisfy
  // it. Restricting the look-up to the rule would lock them out.
  const ready = isEmail.value ? EMAIL_RE.test(was) : true;
  if (!ready) return;
  timer = setTimeout(() => {
    if (identifier.value.trim() === was) void resolve();
  }, 350);
});

async function onSubmit() {
  if (!canSubmit.value) return;
  if (mode.value === "idle") {
    // Not resolved yet (e.g. the user typed and pressed Enter at once).
    await resolve();
    if (mode.value === "idle") return;
  }
  loading.value = true;
  try {
    const id = identifier.value.trim();
    if (mode.value === "new") {
      await signUpEmail(
        signUpName.value,
        newAccountEmail.value,
        password.value,
      );
    } else {
      await signInEmail(id, password.value);
    }
    await navigateTo(redirectTarget());
  } catch (e) {
    toast.error(messageFromError(e, t("auth.login.failed")));
  } finally {
    loading.value = false;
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
            :disabled="loading"
          />
          <p v-if="checking" class="text-xs text-muted-foreground">
            {{ t("auth.combined.checking") }}
          </p>
          <p v-else-if="mode === 'new'" class="text-xs text-muted-foreground">
            {{ t("auth.combined.newHint") }}
          </p>
        </div>

        <div v-if="needsName" class="flex flex-col gap-2">
          <Label for="username">{{ t("auth.register.nameLabel") }}</Label>
          <Input
            id="username"
            v-model="username"
            :placeholder="t('auth.register.namePlaceholder')"
            autocomplete="username"
            :maxlength="USERNAME_MAX"
            :disabled="loading"
          />
          <p class="text-xs text-muted-foreground">
            {{ t("auth.register.nameHint") }}
          </p>
          <p v-if="usernameProblem" class="text-xs text-red-600">
            {{ usernameProblem }}
          </p>
        </div>

        <div v-if="needsEmail" class="flex flex-col gap-2">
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

        <div v-if="mode !== 'idle'" class="flex flex-col gap-2">
          <Label for="password">{{
            mode === "new"
              ? t("auth.register.passwordLabel")
              : t("auth.login.passwordLabel")
          }}</Label>
          <Input
            id="password"
            v-model="password"
            type="password"
            placeholder="••••••••"
            :autocomplete="mode === 'new' ? 'new-password' : 'current-password'"
            :disabled="loading"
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
            :disabled="loading"
          />
          <p
            v-if="confirmPassword && password !== confirmPassword"
            class="text-xs text-red-600"
          >
            {{ t("auth.register.passwordMismatch") }}
          </p>
        </div>

        <Button type="submit" :disabled="!canSubmit" class="mt-1">
          <Icon
            v-if="loading || checking"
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
