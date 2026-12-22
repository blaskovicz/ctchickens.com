<script setup lang="ts">
import { computed } from 'vue';
import { useStore } from 'vuex';

const props = defineProps<{
  breederId: string;
  variant?: string;
}>();

const store = useStore();

const variantClass = computed(() => `bg-${props.variant || 'primary'}`);

// The featured farm rotates weekly and is derived in the store, not saved on the listing.
const show = computed(() => store.getters.featuredBreeder?.id === props.breederId);
</script>

<template>
  <span v-if="show" class="badge d-inline-flex align-items-center" :class="variantClass">
    <i class="bi bi-star-fill me-1"></i>Featured
  </span>
</template>
