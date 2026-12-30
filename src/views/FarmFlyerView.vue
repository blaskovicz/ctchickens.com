<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { useStore } from 'vuex';
import { BButton, BFormCheckbox, BSpinner } from 'bootstrap-vue-next';
import type { Breeder } from '../types';
import MarkdownContent from '../components/MarkdownContent.vue';
import FarmQrCode from '../components/FarmQrCode.vue';
import { farmLink, farmQrLink } from '../composables/useFarmLink';
import { usePageTitle } from '../composables/usePageTitle';
import { dedupeTags } from '../composables/useTags';
import { generateSlug, splitBreederName } from '../composables/useBreederUtils';
import { trackEvent } from '../firebase';

const MAX_TAGS = 6;
const MAX_PICTURES = 3;
const TEAR_OFF_TABS = 8;

const route = useRoute();
const store = useStore();

const breeders = computed(() => store.getters.allBreeders as Breeder[]);
const breeder = computed(() => breeders.value.find(b => generateSlug(b.name) === route.params.slug));
const name = computed(() => splitBreederName(breeder.value?.name ?? ''));
const tags = computed(() => dedupeTags(breeder.value?.tags).slice(0, MAX_TAGS));
const selling = computed(() => (breeder.value?.selling ?? '').trim());
const showTabs = ref(false);
// The logo sits between two farm photos. Without a logo, photos take its place.
const broken = ref<string[]>([]);
const pictures = computed(() => {
  const logo = [breeder.value?.logo].filter((url): url is string => !!url && !broken.value.includes(url));
  const photos = (breeder.value?.images ?? [])
    .filter(url => url && url !== breeder.value?.logo && !broken.value.includes(url))
    .slice(0, MAX_PICTURES - logo.length);
  return [...photos.slice(0, 1), ...logo, ...photos.slice(1)].map(url => ({ url, isLogo: logo.includes(url) }));
});

// A lot of text or tags, or the tear-off tabs, gets smaller type and QR code, so the pictures keep their room.
const density = computed(() => {
  const amount = selling.value.length + tags.value.length * 20;
  if (showTabs.value || amount > (pictures.value.length > 0 ? 80 : 220)) return 'flyer-compact';
  return amount > 120 ? 'flyer-medium' : '';
});

usePageTitle(() => {
  if (breeder.value) return `${name.value.main} Flyer`;
  return breeders.value.length > 0 ? 'Member Not Found' : null;
});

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
      <div class="flyer-toolbar d-flex flex-wrap justify-content-between align-items-center gap-3 mb-3 d-print-none">
        <BButton :to="`/directory/${route.params.slug}`" variant="outline-secondary">
          <i class="bi bi-arrow-left me-1"></i>Back
        </BButton>
        <div class="flyer-tabs-option">
          <BFormCheckbox v-model="showTabs">Include tear-off tabs</BFormCheckbox>
        </div>
        <BButton variant="primary" @click="print"><i class="bi bi-printer me-2"></i>Print</BButton>
      </div>

      <div class="flyer" :class="[density, { 'flyer-with-tabs': showTabs }]">
        <div class="flyer-body">
          <div class="flyer-banner">
            <img src="/hen.png" alt="" />Connecticut Backyard Chickens
          </div>

          <div v-if="pictures.length > 0" class="flyer-pictures">
            <img
              v-for="picture in pictures"
              :key="picture.url"
              :src="picture.url"
              :alt="picture.isLogo ? `${name.main} logo` : ''"
              :class="picture.isLogo ? 'flyer-logo' : 'flyer-photo'"
              referrerpolicy="no-referrer"
              @error="broken.push(picture.url)"
            />
          </div>

          <div class="flyer-details">
            <h1 class="flyer-name" :class="{ 'flyer-name-long': (name.main ?? '').length > 16 }">{{ name.main }}</h1>
            <div class="flyer-town">
              <span><i class="bi bi-geo-alt-fill"></i> {{ breeder.location }}</span>
              <span v-if="breeder.verified" class="flyer-verified"><i class="bi bi-patch-check-fill"></i> Verified</span>
            </div>
            <MarkdownContent v-if="selling" :text="selling" class="flyer-selling" />
            <div v-if="tags.length > 0" class="flyer-tags">
              <span v-for="tag in tags" :key="tag">{{ tag }}</span>
            </div>
          </div>

          <div class="flyer-scan">
            <div class="flyer-cta">Shop local! Find me here:</div>
            <div class="flyer-link">{{ link.replace('https://', '') }}</div>
            <FarmQrCode :url="farmQrLink(breeder, 'flyer')" class="flyer-qr" />
            <div class="flyer-scan-hint">Scan to see what's available</div>
          </div>
        </div>

        <div v-if="showTabs" class="flyer-tabs">
          <div v-for="n in TEAR_OFF_TABS" :key="n" class="flyer-tab">
            <FarmQrCode :url="farmQrLink(breeder, 'flyer_tab')" small class="flyer-tab-qr" />
            <div class="flyer-tab-name">{{ name.main }}</div>
            <div>ctchickens.com</div>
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
.flyer-tabs-option {
  margin-left: auto;
}
@media (max-width: 575.98px) {
  /* Its own row under the buttons. */
  .flyer-tabs-option {
    order: 1;
    width: 100%;
  }
}
.flyer {
  container-type: inline-size;
  aspect-ratio: 8.5 / 11;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: #fff;
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.15);
  print-color-adjust: exact;
  -webkit-print-color-adjust: exact;
}
.flyer-body {
  flex: 1;
  min-height: 0;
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
.flyer-pictures {
  width: 100%;
  /* Gives up height when a long name or many tags need the room. */
  flex: 0 1 28cqw;
  min-height: 0;
  display: flex;
  justify-content: center;
  gap: 2cqw;
  padding-inline: 6cqw;
  container: pictures / size;
}
/* Too squeezed to be worth showing. */
@container pictures (min-aspect-ratio: 8 / 1) {
  .flyer-pictures img {
    display: none;
  }
}
.flyer-pictures img {
  width: 31.8%;
  height: 100%;
  border-radius: 1.5cqw;
}
.flyer-photo {
  object-fit: cover;
}
.flyer-logo {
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
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  column-gap: 3cqw;
  margin-top: 1.5cqw;
  font-size: 3.6cqw;
}
.flyer-verified {
  color: #1e3a8a;
  font-weight: 700;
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
.flyer-selling {
  margin-top: 2.5cqw;
  font-size: 3.4cqw;
  font-weight: 500;
  line-height: 1.35;
  text-wrap: balance;
  overflow-wrap: anywhere;
}
.flyer-qr {
  width: 36cqw;
}
.flyer-scan-hint {
  font-style: italic;
  font-size: 3.6cqw;
  font-weight: 600;
}
.flyer-cta {
  font-size: 5cqw;
  font-weight: 800;
  line-height: 1.2;
}
.flyer-link {
  color: #1e3a8a;
  font-size: 2.4cqw;
  font-weight: 600;
}

.flyer-selling :deep(*) {
  margin: 0;
  padding: 0;
  font-size: inherit;
  line-height: inherit;
  list-style-position: inside;
}

.flyer-medium .flyer-selling {
  font-size: 2.9cqw;
}
.flyer-compact .flyer-selling {
  font-size: 2.5cqw;
}
.flyer-compact .flyer-tags {
  gap: 0.8cqw;
  margin-top: 1.5cqw;
}
.flyer-compact .flyer-tags span {
  padding: 0.4cqw 1.6cqw;
  font-size: 2.2cqw;
}
.flyer-compact .flyer-qr {
  width: 29cqw;
}
.flyer-compact .flyer-cta {
  font-size: 4.4cqw;
}
.flyer-compact .flyer-scan-hint {
  font-size: 3cqw;
}

.flyer-with-tabs .flyer-body {
  gap: 1.5cqw;
  padding-bottom: 2cqw;
}
.flyer-with-tabs .flyer-banner {
  padding: 1.5cqw;
}
.flyer-with-tabs .flyer-name-long {
  font-size: 6cqw;
}
.flyer-with-tabs .flyer-qr {
  width: 23.5cqw;
}
.flyer-tabs {
  display: flex;
  /* Room for the edges most printers can't print on. */
  padding: 0 2cqw;
  border-top: 0.15cqw dashed #9ca3af;
}
.flyer-tab {
  flex: 1 1 0;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 0.4cqw 0.6cqw 2.4cqw;
  color: #1f2937;
  font-size: 1.2cqw;
  line-height: 1.2;
  text-align: center;
}
.flyer-tab + .flyer-tab {
  border-left: 0.15cqw dashed #9ca3af;
}
.flyer-tab-qr {
  width: 10.6cqw;
}
.flyer-tab-name {
  margin-block: 0.2cqw 0.3cqw;
  font-size: 1.35cqw;
  font-weight: 700;
  overflow-wrap: anywhere;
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
