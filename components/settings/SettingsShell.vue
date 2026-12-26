<script setup lang="ts">
import type { RouteLocationRaw } from "vue-router";
import { SETTINGS_FOOTER } from "~/lib/settingsLayout";

// GitHub settings layout: a title, then a two-column body — left section nav
// (NuxtLinks, each with an optional icon) + right content. The parent decides
// which section is active (`active` prop) so both sub-route and ?section=
// navigation styles both work.
//
// The two columns run from the very top of the page to the very bottom: at lg
// the shell grows into the page's height and bleeds through the page's top
// and bottom padding, so the nav/content divider is one unbroken line.
// The title sits level with the content (same top padding, inside the column). The
// right column ends in a zero-height sticky footer that a SettingsSaveBar
// teleports itself into — which puts the bar's top edge across the full
// width of the right column, right at the divider.
defineProps<{
  title: string;
  active: string;
  /** { key, label, to, icon } — to=null renders a plain group heading row. */
  sections: {
    key: string;
    label: string;
    to?: RouteLocationRaw | null;
    icon?: string;
  }[];
}>();

/** Where SettingsSaveBar renders: the sticky foot of the content column. */
const footer = ref<HTMLElement | null>(null);
provide(SETTINGS_FOOTER, footer);
</script>

<template>
  <div class="flex flex-col gap-6 lg:flex-row lg:flex-1 lg:gap-0 lg:-my-8">
    <!-- the page's own padding lives INSIDE the columns, so the border runs
         over the shell's whole height -->
    <aside class="w-full shrink-0 lg:w-56 lg:border-r lg:pb-8 lg:pr-5 lg:pt-8">
      <h2 class="mb-2 text-base font-semibold">{{ title }}</h2>
      <nav class="flex flex-col gap-0.5">
        <template v-for="s in sections" :key="s.key">
          <div
            v-if="!s.to"
            class="mt-3 px-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground"
          >
            {{ s.label }}
          </div>
          <NuxtLink
            v-else
            :to="s.to"
            class="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm transition-colors"
            :class="
              active === s.key
                ? 'bg-accent font-medium text-foreground'
                : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground'
            "
          >
            <Icon v-if="s.icon" :spec="s.icon" :size="15" class="shrink-0" />
            {{ s.label }}
          </NuxtLink>
        </template>
      </nav>
    </aside>

    <!-- the right column: optional page header, the content, then the
         sticky footer the save bar lives in. The footer sits outside the
         padding, so the bar spans the column from the divider onwards. -->
    <div class="flex min-w-0 flex-1 flex-col lg:pt-8">
      <div class="lg:pl-8"><slot name="header" /></div>
      <div class="flex-1 lg:pb-8 lg:pl-8">
        <slot />
      </div>
      <div ref="footer" class="sticky bottom-0 z-50 h-0">
        <slot name="footer" />
      </div>
    </div>
  </div>
</template>
