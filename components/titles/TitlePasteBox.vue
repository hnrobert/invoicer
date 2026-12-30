<script setup lang="ts">
import { parseInvoiceTitle, filledCount } from "~/lib/invoiceTitle";
import type { ParsedTitle } from "~/lib/invoiceTitle";

/**
 * "Paste the 开票信息 and it fills itself in" — wherever an invoice title is
 * entered. The pasted block is parsed in the browser (lib/invoiceTitle, no
 * request); the result is handed to the parent, which spreads it over its
 * own fields. Ordinary text is left alone (it stays in the box): the box
 * just reports that nothing was recognised.
 */
const emit = defineEmits<{ parsed: [value: ParsedTitle] }>();

const { t } = useI18n();
const text = ref("");
const hint = ref("");
const recognized = ref(false);

function apply() {
  const value = text.value;
  if (!value.trim()) return;
  const parsed = parseInvoiceTitle(value);
  const n = filledCount(parsed);
  // a lone name is what any sentence parses to — not enough to act on here
  // (pasting it straight into the title field still works as before)
  const hit = !!parsed.taxId || n >= 2;
  recognized.value = hit;
  hint.value = hit ? t("titles.pasted", { n }) : t("titles.pasteUnrecognized");
  if (hit) {
    emit("parsed", parsed);
    text.value = "";
  }
}

/** Called by the parent when the surrounding form is (re)opened. */
function reset() {
  text.value = "";
  hint.value = "";
}
defineExpose({ reset });
</script>

<template>
  <div class="flex flex-col gap-1.5">
    <div class="flex items-center gap-1.5 text-sm">
      <Icon spec="ClipboardPaste" :size="14" class="text-muted-foreground" />
      <span>{{ t("titles.pasteBox") }}</span>
      <span class="text-xs text-muted-foreground">{{
        t("titles.pasteBoxHint")
      }}</span>
    </div>
    <textarea
      v-model="text"
      rows="2"
      class="w-full resize-y rounded-md border bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
      :placeholder="t('titles.pastePlaceholder')"
      @input="apply"
      @blur="apply"
    />
    <p
      v-if="hint"
      class="flex items-center gap-1.5 text-xs"
      :class="
        recognized
          ? 'text-emerald-700 dark:text-emerald-400'
          : 'text-muted-foreground'
      "
    >
      <Icon :spec="recognized ? 'Check' : 'Info'" :size="13" />
      {{ hint }}
    </p>
  </div>
</template>
