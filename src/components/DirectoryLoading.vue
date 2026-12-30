<script setup lang="ts">
import { onMounted } from 'vue';
import { useStore } from 'vuex';
import LoadFailed from './LoadFailed.vue';

const store = useStore();
onMounted(() => store.dispatch('fetchDirectory'));
</script>

<template>
  <LoadFailed v-if="store.getters.directoryStatus === 'failed'" />
  <div v-else class="text-center py-5">
    <div class="spinner-border text-primary" role="status">
      <span class="visually-hidden">Loading...</span>
    </div>
  </div>
</template>
