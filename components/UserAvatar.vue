<script setup lang="ts">
// A user's picture, or the first letter of their name when they have none
// (or the picture fails to load).
const props = withDefaults(
  defineProps<{
    name?: string | null;
    email?: string | null;
    image?: string | null;
    /** Tailwind size classes for the circle, e.g. `size-9`. */
    size?: string;
    /** Extra classes (e.g. a larger initial). */
    class?: string;
  }>(),
  { name: null, email: null, image: null, size: "size-9", class: "" },
);
const failed = ref(false);
watch(
  () => props.image,
  () => (failed.value = false),
);
</script>

<template>
  <span
    :class="[
      'flex shrink-0 items-center justify-center overflow-hidden rounded-full border bg-muted text-sm font-semibold',
      size,
      props.class,
    ]"
  >
    <img
      v-if="image && !failed"
      :src="image"
      :alt="name ?? ''"
      class="size-full object-cover"
      @error="failed = true"
    />
    <template v-else>{{ (name || email || "?")[0]?.toUpperCase() }}</template>
  </span>
</template>
