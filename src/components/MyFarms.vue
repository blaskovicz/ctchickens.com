<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useStore } from 'vuex';
import { BBadge } from 'bootstrap-vue-next';
import LoadFailed from './LoadFailed.vue';
import VerifiedBadge from './VerifiedBadge.vue';
import { fetchMemberships } from '../composables/useMemberships';
import { useBreederUtils } from '../composables/useBreederUtils';
import { formatDay } from '../membership-format';
import type { MembershipSummary } from '../shared-membership';
import type { Breeder } from '../types';

const store = useStore();
const { generateSlug } = useBreederUtils();

const farms = computed(() => store.getters.myBreeders as Breeder[]);
const memberships = ref<Record<string, MembershipSummary>>({});

const farmLink = (farm: Breeder) =>
  farm.status === 'draft' ? `/get-listed/${farm.id}` : `/directory/${generateSlug(farm.name)}`;

const membershipText = (farm: Breeder) => {
  const m = memberships.value[farm.id];
  if (!m || !farm.verified) return '';
  if (m.comp) return 'Free membership';
  return m.paidThrough ? `Membership paid through ${formatDay(m.paidThrough)}` : '';
};

const verifiedIds = computed(() => farms.value.filter(f => f.verified && f.status !== 'draft').map(f => f.id).join('|'));
watch(verifiedIds, async (ids) => {
  if (!ids) return;
  try {
    memberships.value = await fetchMemberships(ids.split('|'));
  } catch (err) {
    console.warn('Could not load memberships:', err); // the list still works without due dates
  }
}, { immediate: true });

onMounted(() => {
  if (store.getters.allBreeders.length === 0) store.dispatch('fetchDirectory');
});
</script>

<template>
  <div v-if="farms.length" class="card mb-4 border-0 shadow-sm">
    <div class="card-header bg-white border-bottom fw-semibold text-muted small text-uppercase">My Farms</div>
    <div class="list-group list-group-flush">
      <router-link v-for="farm in farms" :key="farm.id" :to="farmLink(farm)" class="list-group-item list-group-item-action d-flex align-items-center gap-2 py-3">
        <div class="flex-grow-1">
          <div class="d-flex flex-wrap align-items-center gap-2">
            <span class="fw-semibold">{{ farm.name }}</span>
            <VerifiedBadge :verified="farm.verified" />
            <BBadge v-if="farm.status === 'draft'" variant="secondary">Draft</BBadge>
          </div>
          <div v-if="membershipText(farm)" class="small text-muted">{{ membershipText(farm) }}</div>
        </div>
        <i class="bi bi-chevron-right text-muted"></i>
      </router-link>
    </div>
  </div>
  <LoadFailed v-else-if="store.getters.directoryStatus === 'failed'" />
</template>
