<script setup lang="ts">
import { computed } from 'vue';
import { dedupeTags, normalizeTag } from '../composables/useTags';

const props = withDefaults(defineProps<{
  tags?: string[];
  max?: number;
  activeTag?: string;
  onDark?: boolean;
}>(), {
  tags: () => [],
  max: Infinity,
  activeTag: '',
  onDark: false
});

const allTags = computed(() => dedupeTags(props.tags));
const visibleTags = computed(() => allTags.value.slice(0, props.max));
const hiddenCount = computed(() => allTags.value.length - visibleTags.value.length);
</script>

<template>
  <div v-if="allTags.length > 0" class="d-flex flex-wrap align-items-center gap-2">
    <router-link
      v-for="tag in visibleTags"
      :key="tag"
      :to="{ path: '/directory', query: { tag: normalizeTag(tag) } }"
      class="tag-chip"
      :class="{ 'tag-chip-dark': onDark, active: activeTag !== '' && normalizeTag(tag) === activeTag }"
      :title="`See everyone tagged ${tag}`"
      @click.stop
    >{{ tag }}</router-link>
    <span v-if="hiddenCount > 0" class="small" :class="onDark ? 'text-white-50' : 'text-muted'">+{{ hiddenCount }} more</span>
  </div>
</template>
