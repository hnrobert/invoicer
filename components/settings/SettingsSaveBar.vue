<script setup lang="ts">
import { SETTINGS_FOOTER } from "~/lib/settingsLayout";

/**
 * Sticky bottom save/discard bar (ported from verifier-gateway's SaveBar) —
 * the unified "modify & save" affordance for every settings surface. Slides up
 * while there are unsaved changes (or right after a successful save, to flash
 * "✓ 已保存" inline before retracting). The actual dirty/save/discard logic
 * lives in each page; this is pure presentation.
 *
 * Inside a SettingsShell it renders in the shell's sticky footer: pinned to
 * the viewport bottom and exactly as wide as the content column, so its top
 * edge meets the nav/content divider. Without a shell it falls back to a bar
 * fixed across the viewport bottom.
 */
defineProps<{ dirty: boolean; saving: boolean; saved?: boolean }>();
defineEmits<{ save: []; discard: [] }>();
const { t } = useI18n();
const footer = inject(SETTINGS_FOOTER, ref<HTMLElement | null>(null));

/**
 * In the shell the bar is pinned to the viewport bottom (over the site
 * footer, like any grounded bar) and horizontally to the content column's
 * edges — read off the column's sticky foot, and kept in step when the
 * window or the nav changes size. Its row is inset like the content above
 * it, so the label lines up with the page instead of touching the divider.
 */
const pinned = ref<Record<string, string>>({});
function syncPin() {
  const el = footer.value;
  if (!el) return;
  const r = el.getBoundingClientRect();
  pinned.value = {
    position: "fixed",
    left: `${r.left}px`,
    // clientWidth: excludes a classic scrollbar, innerWidth does not — a bar
    // sized by innerWidth would stop short of the column's right edge
    right: `${document.documentElement.clientWidth - r.right}px`,
    bottom: "0",
  };
}
const observer =
  typeof ResizeObserver === "undefined" ? null : new ResizeObserver(syncPin);
watch(footer, (el) => {
  if (el) observer?.observe(el);
  syncPin();
});
onMounted(() => {
  syncPin();
  window.addEventListener("resize", syncPin);
});
onUnmounted(() => {
  observer?.disconnect();
  window.removeEventListener("resize", syncPin);
});
</script>

<template>
  <Teleport v-if="footer" :to="footer">
    <Transition name="savebar">
      <div
        v-if="dirty || saved"
        class="z-50 border-t bg-background/95 backdrop-blur"
        :style="pinned"
      >
        <div class="flex items-center justify-between gap-3 py-3 pr-1 lg:pl-8">
          <span class="text-sm text-muted-foreground">
            <template v-if="saved"
              >✓ {{ t("settings.savebar.saved") }}</template
            >
            <template v-else>{{ t("settings.savebar.unsaved") }}</template>
          </span>
          <div class="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              :disabled="saving || saved"
              @click="$emit('discard')"
            >
              {{ t("settings.savebar.discard") }}
            </Button>
            <Button
              size="sm"
              :disabled="saving || saved"
              @click="$emit('save')"
            >
              {{
                saving
                  ? t("settings.savebar.saving")
                  : saved
                    ? t("settings.savebar.saved")
                    : t("settings.savebar.save")
              }}
            </Button>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>

  <Transition v-else name="savebar">
    <div v-if="dirty || saved" class="fixed inset-x-0 bottom-0 z-50">
      <div class="border-t bg-background/95 backdrop-blur">
        <div
          class="mx-auto flex w-full max-w-7xl items-center justify-between gap-3 px-4 py-3 sm:px-6"
        >
          <span class="text-sm text-muted-foreground">
            <template v-if="saved"
              >✓ {{ t("settings.savebar.saved") }}</template
            >
            <template v-else>{{ t("settings.savebar.unsaved") }}</template>
          </span>
          <div class="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              :disabled="saving || saved"
              @click="$emit('discard')"
            >
              {{ t("settings.savebar.discard") }}
            </Button>
            <Button
              size="sm"
              :disabled="saving || saved"
              @click="$emit('save')"
            >
              {{
                saving
                  ? t("settings.savebar.saving")
                  : saved
                    ? t("settings.savebar.saved")
                    : t("settings.savebar.save")
              }}
            </Button>
          </div>
        </div>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.savebar-enter-active,
.savebar-leave-active {
  transition:
    transform 0.25s cubic-bezier(0.4, 0, 0.2, 1),
    opacity 0.25s;
}
.savebar-enter-from,
.savebar-leave-to {
  transform: translateY(100%);
  opacity: 0;
}
</style>
