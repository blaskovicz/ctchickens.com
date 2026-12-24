<script setup lang="ts">
import { computed, onMounted } from 'vue';
import { useRoute } from 'vue-router';
import { useStore } from 'vuex';
import { BButton, BSpinner } from 'bootstrap-vue-next';
import type { Breeder } from '../types';
import FarmQrCode from '../components/FarmQrCode.vue';
import { farmLink, farmQrLink } from '../composables/useFarmLink';
import { dedupeTags } from '../composables/useTags';
import { generateSlug, splitBreederName } from '../composables/useBreederUtils';
import { trackEvent } from '../firebase';

const MAX_TAGS = 6;

const route = useRoute();
const store = useStore();

const breeders = computed(() => store.getters.allBreeders as Breeder[]);
const breeder = computed(() => breeders.value.find(b => generateSlug(b.name) === route.params.slug));
const name = computed(() => splitBreederName(breeder.value?.name ?? ''));
const tags = computed(() => dedupeTags(breeder.value?.tags).slice(0, MAX_TAGS));
const link = computed(() => (breeder.value ? farmLink(breeder.value) : ''));

onMounted(() => {
  if (breeders.value.length === 0) store.dispatch('fetchDirectory');
});

const print = () => {
  trackEvent('share', { method: 'print_flyer', breeder_id: breeder.value?.id });
  window.print();
};
</script>

<template>
  <div class="flyer-page container py-4">
    <!-- @page can't be scoped, so it's only on the page while the flyer is open. -->
    <component :is="'style'">@page { size: letter portrait; margin: 0; }</component>
    <div v-if="breeder">
      <div class="flyer-toolbar d-flex justify-content-between align-items-center mb-3 d-print-none">
        <BButton :to="`/directory/${route.params.slug}`" variant="outline-secondary">
          <i class="bi bi-arrow-left me-1"></i>Back
        </BButton>
        <BButton variant="primary" @click="print"><i class="bi bi-printer me-2"></i>Print</BButton>
      </div>

      <div class="flyer">
        <div class="flyer-body">
          <div class="flyer-banner">
            <img src="/hen.png" alt="" />Connecticut Backyard Chickens
          </div>

          <img v-if="breeder.logo" :src="breeder.logo" :alt="`${name.main} logo`" class="flyer-photo" referrerpolicy="no-referrer" />

          <div class="flyer-details">
            <h1 class="flyer-name" :class="{ 'flyer-name-long': (name.main ?? '').length > 16 }">{{ name.main }}</h1>
            <div class="flyer-town"><i class="bi bi-geo-alt-fill"></i> {{ breeder.location }}</div>
            <div v-if="tags.length > 0" class="flyer-tags">
              <span v-for="tag in tags" :key="tag">{{ tag }}</span>
            </div>
            <div v-else-if="breeder.selling" class="flyer-selling">{{ breeder.selling }}</div>
          </div>

          <div class="flyer-scan">
            <div class="flyer-cta">Find me on our local marketplace:</div>
            <FarmQrCode :url="farmQrLink(breeder, 'flyer')" class="flyer-qr" />
            <div class="flyer-scan-hint">Scan to see what's available</div>
            <div class="flyer-link">{{ link.replace('https://', '') }}</div>
          </div>
        </div>
      </div>
    </div>

    <div v-else-if="breeders.length > 0" class="text-center py-5">
      <h2 class="fw-bold">Member Not Found</h2>
    </div>
    <div v-else class="text-center py-5"><BSpinner variant="primary" label="Loading..." /></div>
  </div>
</template>

<style scoped>
/* Sized in cqw (1% of the flyer's width), so the preview matches the printed page at any size. */
.flyer-toolbar,
.flyer {
  width: 100%;
  max-width: 8.5in;
  margin-inline: auto;
}
.flyer {
  container-type: inline-size;
  aspect-ratio: 8.5 / 11;
  overflow: hidden;
  background: #fff;
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.15);
  print-color-adjust: exact;
  -webkit-print-color-adjust: exact;
}
.flyer-body {
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: space-between;
  gap: 2.5cqw;
  padding-bottom: 5cqw;
  text-align: center;
  color: #1f2937;
}
.flyer-banner {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 2cqw;
  padding: 2.5cqw;
  background: #1e3a8a;
  color: #fff;
  font-size: 4cqw;
  font-weight: 700;
}
.flyer-banner img {
  width: 7cqw;
  height: 7cqw;
  border-radius: 1cqw;
  background: #fff;
}
.flyer-photo {
  width: 30cqw;
  /* Gives up height when a long name or many tags need the room. */
  flex: 0 1 30cqw;
  min-height: 0;
  object-fit: contain;
}
.flyer-details {
  width: 100%;
  padding-inline: 6cqw;
}
.flyer-name {
  margin: 0;
  color: #1e3a8a;
  font-size: 10cqw;
  font-weight: 800;
  line-height: 1.05;
  overflow-wrap: anywhere;
}
.flyer-name-long {
  font-size: 7cqw;
}
.flyer-town {
  margin-top: 1.5cqw;
  font-size: 3.6cqw;
}
.flyer-tags {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 1.2cqw;
  margin-top: 2.5cqw;
}
.flyer-tags span {
  padding: 0.6cqw 2.4cqw;
  border: 0.25cqw solid #1e3a8a;
  border-radius: 10cqw;
  color: #1e3a8a;
  font-size: 2.8cqw;
  font-weight: 600;
}
.flyer-tags span::first-letter {
  text-transform: uppercase;
}
/* Stands in for tags. Often long, so it stops after two lines. */
.flyer-selling {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  overflow: hidden;
  margin-top: 2.5cqw;
  color: #1e3a8a;
  font-size: 3.8cqw;
  font-weight: 600;
  line-height: 1.35;
}
.flyer-qr {
  width: 36cqw;
}
.flyer-scan-hint {
  font-size: 3.6cqw;
  font-weight: 600;
}
.flyer-cta {
  font-size: 5cqw;
  font-weight: 800;
  line-height: 1.2;
}
.flyer-link {
  font-size: 2.4cqw;
  color: #4b5563;
}

@media print {
  .flyer-page {
    max-width: none;
    padding: 0 !important;
    margin: 0;
  }
  .flyer {
    max-width: none;
    /* Slightly short of a full page, so rounding can't spill onto a second one. */
    aspect-ratio: 8.5 / 10.95;
    box-shadow: none;
    break-inside: avoid;
  }
}
</style>
