<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { BButton, BFormInput, BModal } from 'bootstrap-vue-next';
import type { Breeder } from '../types';
import FarmQrCode from './FarmQrCode.vue';
import { farmLink, farmQrLink } from '../composables/useFarmLink';
import { generateSlug, splitBreederName } from '../composables/useBreederUtils';
import { trackEvent } from '../firebase';

const props = defineProps<{ breeder: Breeder }>();
const show = defineModel<boolean>({ required: true });

const link = computed(() => farmLink(props.breeder));
const facebookLink = computed(() =>
  `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(link.value)}`
);
const copyState = ref<'idle' | 'copied' | 'failed'>('idle');

watch(show, () => { copyState.value = 'idle'; });

const trackShare = (method: string) => trackEvent('share', { method, breeder_id: props.breeder.id });

const copyLink = async () => {
  try {
    await navigator.clipboard.writeText(link.value);
    copyState.value = 'copied';
    trackShare('copy_link');
  } catch {
    copyState.value = 'failed';
  }
};
</script>

<template>
  <BModal v-model="show" :title="`Share ${splitBreederName(breeder.name).main}`" centered no-footer>
    <div class="text-center mb-3">
      <div class="fw-bold fs-5 text-dark">Find me on our local marketplace:</div>
      <FarmQrCode :url="farmQrLink(breeder, 'share_dialog')" class="share-qr" />
      <div class="text-muted">Scan to see what's available</div>
    </div>

    <div class="input-group">
      <BFormInput :model-value="link" readonly aria-label="Link to this page" @focus="($event.target as HTMLInputElement).select()" />
      <BButton :variant="copyState === 'copied' ? 'success' : 'primary'" @click="copyLink">
        <i class="bi me-1" :class="copyState === 'copied' ? 'bi-check-lg' : 'bi-clipboard'"></i>{{ copyState === 'copied' ? 'Copied' : 'Copy link' }}
      </BButton>
    </div>
    <div v-if="copyState === 'failed'" class="small text-danger mt-1" role="alert">
      Couldn't copy. Select the link above and copy it yourself.
    </div>

    <div class="d-grid gap-2 mt-3">
      <a
        :href="facebookLink"
        target="_blank"
        rel="noopener"
        data-trusted
        class="btn btn-facebook text-white"
        @click="trackShare('facebook')"
      >
        <i class="bi bi-facebook me-2"></i>Share on Facebook
      </a>
      <router-link
        :to="{ name: 'farm-flyer', params: { slug: generateSlug(breeder.name) } }"
        class="btn btn-outline-primary"
        @click="show = false"
      >
        <i class="bi bi-printer me-2"></i>Print flyer
      </router-link>
    </div>
  </BModal>
</template>

<style scoped>
.share-qr {
  width: 220px;
  max-width: 100%;
}
</style>
