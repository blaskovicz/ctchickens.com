<script setup lang="ts">
import { computed } from 'vue';
import { useStore } from 'vuex';
import type { Breeder } from '../types';
import { summarizeTags } from '../composables/useTags';

const TAG_COUNT = 6;

const store = useStore();
const topTags = computed(() =>
  summarizeTags((store.getters.allBreeders as Breeder[]).filter(b => b.verified)).slice(0, TAG_COUNT)
);
</script>

<!-- Reads as part of a sentence, so tags are shown in lowercase (their normalized form). -->
<template>
  <span v-if="topTags.length > 0">Find things like
    <template v-for="(tag, index) in topTags" :key="tag.key"><template v-if="index > 0">, </template><router-link :to="{ path: '/directory', query: { tag: tag.key } }" class="tag-link">{{ tag.key }}</router-link></template>
    and more.</span>
</template>

<style scoped>
.tag-link {
  color: #1e3a8a;
  text-decoration: underline;
  text-decoration-color: #a5b4fc;
  text-underline-offset: 0.2em;
}
.tag-link:hover,
.tag-link:focus-visible {
  text-decoration-color: currentColor;
}
</style>
