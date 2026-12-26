<script setup lang="ts">
// Full-size preview of one uploaded file; the other files in the list are one
// click or arrow key away. The model is the id of the file shown (null = closed).
import type { InvoicePublic } from "#shared/types";

const props = defineProps<{
  /** The files that can be paged through, in display order. */
  files: InvoicePublic[];
}>();
const open = defineModel<number | null>({ default: null });

const { t } = useI18n();
const idx = computed(() => props.files.findIndex((f) => f.id === open.value));
const current = computed(() =>
  idx.value >= 0 ? props.files[idx.value]! : null,
);
const src = (i: InvoicePublic): string => `/api/invoice/${i.id}/file`;

function step(d: number) {
  const n = props.files.length;
  if (!n) return;
  open.value = props.files[(idx.value + d + n) % n]!.id;
}
function onKey(e: KeyboardEvent) {
  if (current.value == null) return;
  if (e.key === "ArrowLeft") step(-1);
  else if (e.key === "ArrowRight") step(1);
}
onMounted(() => window.addEventListener("keydown", onKey));
onUnmounted(() => window.removeEventListener("keydown", onKey));
</script>

<template>
  <Dialog
    :open="current != null"
    @update:open="
      (v) => {
        if (!v) open = null;
      }
    "
  >
    <!-- the dialog's own close button sits in the top-right corner, on top
         of the header's last button; the header carries the close instead -->
    <DialogContent
      class="flex h-[88vh] max-w-[calc(100%-2rem)] flex-col gap-0 p-0 sm:max-w-5xl"
      :show-close-button="false"
    >
      <DialogHeader class="flex-row items-center gap-1 border-b px-4 py-2.5">
        <DialogTitle
          class="min-w-0 flex-1 truncate text-left text-sm font-medium"
          :title="current?.filename"
          >{{ current?.filename }}</DialogTitle
        >
        <span
          v-if="files.length > 1"
          class="pr-1 text-xs tabular-nums text-muted-foreground"
          >{{ idx + 1 }} / {{ files.length }}</span
        >
        <Button
          v-if="files.length > 1"
          variant="ghost"
          size="icon-sm"
          :title="t('campaign.previewPrev')"
          @click="step(-1)"
        >
          <Icon spec="ArrowLeft" :size="16" />
        </Button>
        <Button
          v-if="files.length > 1"
          variant="ghost"
          size="icon-sm"
          :title="t('campaign.previewNext')"
          @click="step(1)"
        >
          <Icon spec="ArrowRight" :size="16" />
        </Button>
        <a
          v-if="current"
          :href="src(current)"
          target="_blank"
          rel="noopener"
          :title="t('campaign.previewOpen')"
          class="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <Icon spec="ArrowUpRight" :size="16" />
        </a>
        <DialogClose as-child>
          <Button
            variant="ghost"
            size="icon-sm"
            :title="t('common.close')"
            @click="open = null"
          >
            <Icon spec="X" :size="16" />
          </Button>
        </DialogClose>
      </DialogHeader>

      <!-- Chrome's own viewer: toolbars hidden, the first page fitted to the width -->
      <iframe
        v-if="current?.fileType === 'pdf'"
        :key="current.id"
        :src="`${src(current)}#toolbar=0&navpanes=0&view=FitH`"
        :title="current.filename"
        class="min-h-0 w-full flex-1 border-0 bg-white"
      />
      <div
        v-else-if="current?.fileType === 'image'"
        class="flex min-h-0 flex-1 items-start justify-center overflow-auto bg-muted/30 p-4"
      >
        <img
          :src="src(current)"
          :alt="current.filename"
          class="max-w-full rounded border"
        />
      </div>
      <!-- 数电票 structured files: no visual render — link the parsed source -->
      <div
        v-else-if="current"
        class="flex flex-1 flex-col items-center justify-center gap-2 py-8 text-sm text-muted-foreground"
      >
        <Icon spec="FileText" :size="24" />
        <span>{{ t("campaign.einvoice") }}</span>
        <a
          :href="`/api/invoice/${current.id}/text`"
          target="_blank"
          class="underline underline-offset-2 hover:text-foreground"
          >{{ t("campaign.viewSource") }}</a
        >
      </div>
    </DialogContent>
  </Dialog>
</template>
