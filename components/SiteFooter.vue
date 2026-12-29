<script setup lang="ts">
const { t } = useI18n();
const year = new Date().getFullYear();

const links = {
  repo: "https://github.com/hnrobert/invoicer",
  author: "https://github.com/hnrobert",
  org: "https://github.com/CompPsyUnion",
  license: "https://www.apache.org/licenses/LICENSE-2.0",
};
</script>

<template>
  <footer class="mt-2 px-4 py-4 text-center text-xs text-muted-foreground">
    <div class="flex flex-wrap items-center justify-center gap-x-1.5 gap-y-1">
      <span>© {{ year }}</span>
      <a
        :href="links.repo"
        target="_blank"
        rel="noopener noreferrer"
        class="underline-offset-2 hover:text-foreground hover:underline"
        >{{ t("footer.site") }}</a
      >
      <span aria-hidden="true">·</span>
      <a
        :href="links.author"
        target="_blank"
        rel="noopener noreferrer"
        class="underline-offset-2 hover:text-foreground hover:underline"
        >{{ t("footer.author") }}</a
      >
      <span aria-hidden="true">@</span>
      <a
        :href="links.org"
        target="_blank"
        rel="noopener noreferrer"
        class="underline-offset-2 hover:text-foreground hover:underline"
        >{{ t("footer.org") }}</a
      >
      <span aria-hidden="true">·</span>
      <a
        :href="links.license"
        target="_blank"
        rel="noopener noreferrer"
        class="underline-offset-2 hover:text-foreground hover:underline"
        >{{ t("footer.license") }}</a
      >
    </div>
  </footer>
</template>
