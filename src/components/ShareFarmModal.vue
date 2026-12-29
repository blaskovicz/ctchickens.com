<script setup lang="ts">
import type { Breeder } from '../types';
import FarmQrCode from './FarmQrCode.vue';
import ShareModal from './ShareModal.vue';
import { farmLink, farmQrLink } from '../composables/useFarmLink';
import { generateSlug, splitBreederName } from '../composables/useBreederUtils';

defineProps<{ breeder: Breeder }>();
const show = defineModel<boolean>({ required: true });
</script>

<template>
  <ShareModal
    v-model="show"
    :name="splitBreederName(breeder.name).main ?? ''"
    :link="farmLink(breeder)"
    :event-params="{ breeder_id: breeder.id }"
  >
    <div class="text-center mb-3">
      <div class="fw-bold fs-5 text-dark">Shop local! Find me here:</div>
      <FarmQrCode :url="farmQrLink(breeder, 'share_dialog')" class="share-qr" />
      <div class="text-muted">Scan to see what's available</div>
    </div>
    <template #actions>
      <router-link
        :to="{ name: 'farm-flyer', params: { slug: generateSlug(breeder.name) } }"
        class="btn btn-outline-primary"
        @click="show = false"
      >
        <i class="bi bi-printer me-2"></i>Print flyer
      </router-link>
    </template>
  </ShareModal>
</template>

<style scoped>
.share-qr {
  width: 220px;
  max-width: 100%;
}
</style>
