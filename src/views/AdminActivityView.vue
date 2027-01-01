<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useStore } from 'vuex';
import { BAlert, BBadge, BButton, BCard, BFormCheckbox, BFormInput, BFormSelect, BSpinner } from 'bootstrap-vue-next';
import AdminDenied from '../components/AdminDenied.vue';
import { isValidRange, loadActivity } from '../activity';
import type { Activity, ActivityItem, ActivityKind, ConversationCount } from '../activity';
import { formatDay } from '../membership-format';
import { addDays, todayInConnecticut } from '../shared-membership';

const ANALYTICS_URL = 'https://console.firebase.google.com/project/ct-chickens/analytics';

const KINDS: Record<ActivityKind, { filter: string; label: string; icon: string }> = {
  'ad-posted': { filter: 'Ads posted', label: 'Ad posted', icon: 'bi-tag' },
  // The nightly cleanup deletes these a week after they're rejected
  'ad-rejected': { filter: 'Ads rejected (last 7 days)', label: 'Ad rejected', icon: 'bi-x-lg' },
  'ad-renewed': { filter: 'Ads renewed', label: 'Ad renewed', icon: 'bi-arrow-repeat' },
  'ad-reposted': { filter: 'Ads reposted', label: 'Ad reposted', icon: 'bi-files' },
  'farm-published': { filter: 'Farms published', label: 'Farm published', icon: 'bi-shop' },
  'farm-updated': { filter: 'Farms updated', label: 'Farm updated', icon: 'bi-pencil' },
  payment: { filter: 'Payments', label: 'Membership payment', icon: 'bi-credit-card' },
};
const showOptions = [
  { value: '', text: 'All activity' },
  ...Object.entries(KINDS).map(([value, { filter }]) => ({ value, text: filter })),
  { value: 'messages', text: 'Messages' },
];

const route = useRoute();
const router = useRouter();
const store = useStore();
const isAdmin = computed<boolean>(() => store.getters.isAdmin);

// The filters live in the address, so a view can be bookmarked or shared.
const setQuery = (key: string, value?: string) => router.replace({ query: { ...route.query, [key]: value } });

const show = computed({
  get: () => (route.query.show as string | undefined) ?? '',
  set: value => setQuery('show', value || undefined),
});
const dateFilter = (key: string, fallback: () => string) => computed({
  get: () => (route.query[key] as string | undefined) ?? fallback(),
  // A cleared date stays in as empty. Dropping it would put the default back mid-typing.
  set: value => setQuery(key, value),
});
// Brought up to date on every load, in case the page stays open past midnight
const today = ref(todayInConnecticut());
const from = dateFilter('from', () => addDays(today.value, -30));
const to = dateFilter('to', () => today.value);

// Off, whatever the address says, where it would only hide everything.
const checkFilter = (key: string, applies: () => boolean) => computed({
  get: () => applies() && route.query[key] === '1',
  set: on => setQuery(key, on ? '1' : undefined),
});
// Messages are counted by day, so they have no photo and don't belong to one person.
const onlyMessages = computed(() => show.value === 'messages');
const canHavePhoto = computed(() => show.value !== 'payment' && !onlyMessages.value);
const photoOnly = checkFilter('photo', () => canHavePhoto.value);
const onePerPerson = checkFilter('one', () => !onlyMessages.value);
// Not in the address: Google Analytics records addresses, and this is usually someone's name.
const search = ref('');

const isFiltered = computed(() => !!search.value || Object.keys(route.query).length > 0);
const resetFilters = () => {
  today.value = todayInConnecticut();
  search.value = '';
  router.replace({ query: {} });
};
const expandedDays = ref(new Set<string>());

const activity = ref<Activity | null>(null);
const isLoading = ref(false);
const loadError = ref('');
const rangeOk = computed(() => isValidRange(from.value, to.value));

let latestRequest = 0;
const fetchData = async () => {
  today.value = todayInConnecticut();
  const request = ++latestRequest;
  activity.value = null;
  loadError.value = '';
  isLoading.value = isAdmin.value && rangeOk.value;
  if (!isLoading.value) return;
  try {
    const loaded = await loadActivity(from.value, to.value);
    if (request === latestRequest) activity.value = loaded;
  } catch (e: any) {
    if (request === latestRequest) loadError.value = `Couldn't load activity: ${e.message}`;
  } finally {
    if (request === latestRequest) isLoading.value = false;
  }
};
watch([isAdmin, from, to], fetchData, { immediate: true });

interface MessageDay { id: string; kind: 'messages'; day: string; at: number; total: number; byFarms: number; conversations: ConversationCount[] }

const matches = (...texts: string[]) => {
  const wanted = search.value.trim().toLowerCase();
  return !wanted || texts.some(t => t.toLowerCase().includes(wanted));
};

const shownItems = computed(() => {
  const seen = new Set<string>();
  return [...(activity.value?.items ?? [])]
    .sort((a, b) => b.at - a.at)
    .filter(i => (!show.value || i.kind === show.value) && (!photoOnly.value || i.hasPhoto) && matches(i.person, i.subject))
    .filter((i) => {
      if (!onePerPerson.value) return true;
      if (!i.personId || seen.has(i.personId)) return false;
      seen.add(i.personId);
      return true;
    });
});

const messageDays = computed(() => {
  if (!onlyMessages.value && (show.value || photoOnly.value || onePerPerson.value)) return [];
  const days = new Map<string, MessageDay>();
  for (const c of activity.value?.conversations ?? []) {
    if (!matches(c.from, c.to)) continue;
    const day = days.get(c.day) ?? { id: `messages-${c.day}`, kind: 'messages', day: c.day, at: 0, total: 0, byFarms: 0, conversations: [] };
    days.set(c.day, day);
    day.at = Math.max(day.at, c.at);
    day.total += c.count;
    if (c.sentByFarm) day.byFarms += c.count;
    day.conversations.push(c);
  }
  return [...days.values()];
});

const rows = computed<(ActivityItem | MessageDay)[]>(() =>
  [...shownItems.value, ...messageDays.value].sort((a, b) => b.at - a.at));

const countLabel = computed(() => {
  const n = rows.value.length;
  const [one, many] = onlyMessages.value ? ['day', 'days'] : onePerPerson.value ? ['person', 'people'] : ['result', 'results'];
  return `${n} ${n === 1 ? one : many}`;
});

const toggle = (day: string) => {
  if (!expandedDays.value.delete(day)) expandedDays.value.add(day);
};
</script>

<template>
  <div class="container py-4">
    <AdminDenied v-if="!isAdmin" />

    <div v-else>
      <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-4">
        <h2 class="fw-bold text-primary mb-0">Activity</h2>
        <div class="d-flex gap-2">
          <BButton :href="ANALYTICS_URL" target="_blank" rel="noopener" variant="outline-primary" size="sm">
            <i class="bi bi-bar-chart"></i> See site visits
          </BButton>
          <BButton @click="fetchData" variant="outline-primary" size="sm" :disabled="isLoading">
            <i class="bi bi-arrow-clockwise"></i> Refresh
          </BButton>
        </div>
      </div>

      <div class="row g-2 mb-3">
        <div class="col-6 col-md-3">
          <label class="form-label small mb-1" for="a-show">Show</label>
          <BFormSelect id="a-show" v-model="show" size="sm" :options="showOptions" />
        </div>
        <div class="col-6 col-md-3 order-md-last">
          <label class="form-label small mb-1" for="a-search">Person or farm</label>
          <BFormInput id="a-search" v-model="search" type="search" size="sm" placeholder="Search" />
        </div>
        <div class="col-6 col-md-3">
          <label class="form-label small mb-1" for="a-from">From</label>
          <BFormInput id="a-from" v-model="from" type="date" size="sm" />
        </div>
        <div class="col-6 col-md-3">
          <label class="form-label small mb-1" for="a-to">To</label>
          <BFormInput id="a-to" v-model="to" type="date" size="sm" />
        </div>
      </div>

      <div class="d-flex flex-wrap align-items-center gap-3 mb-3">
        <BFormCheckbox v-if="canHavePhoto" id="a-photo" v-model="photoOnly">Has a photo</BFormCheckbox>
        <BFormCheckbox v-if="!onlyMessages" id="a-one" v-model="onePerPerson">One row per person</BFormCheckbox>
        <BButton v-if="isFiltered" size="sm" variant="link" class="p-0 text-decoration-none" @click="resetFilters">
          <i class="bi bi-x-circle"></i> Reset filters
        </BButton>
        <span v-if="activity" class="small text-muted ms-auto" aria-live="polite" data-test="count">{{ countLabel }}</span>
      </div>

      <BAlert :model-value="!!loadError" variant="danger" class="text-break">{{ loadError }}</BAlert>
      <div v-if="!rangeOk" class="alert alert-warning">Choose a start date, and an end date that isn't before it.</div>
      <div v-if="isLoading" class="text-center py-5"><BSpinner variant="primary" /></div>

      <BCard v-if="activity" no-body class="border-0 shadow-sm">
        <div v-if="rows.length === 0" class="text-center text-muted py-4">No activity matches these filters.</div>
        <template v-for="row in rows" :key="row.id">
          <div v-if="row.kind !== 'messages'" class="border-bottom p-3 d-flex gap-3" data-test="item">
            <i class="bi text-primary" :class="KINDS[row.kind].icon" aria-hidden="true"></i>
            <div class="flex-grow-1 text-break">
              <span class="fw-semibold">{{ row.person }}</span>
              <BBadge v-if="row.hasPhoto" variant="success" class="ms-2">Photo</BBadge>
              <div class="small text-muted">
                {{ KINDS[row.kind].label }}:
                <router-link v-if="row.link" :to="row.link">{{ row.subject }}</router-link>
                <template v-else>{{ row.subject }}</template>
              </div>
            </div>
            <span class="small text-muted text-nowrap">{{ formatDay(row.day) }}</span>
          </div>

          <div v-else class="border-bottom p-3 d-flex gap-3" data-test="messages">
            <i class="bi bi-chat-dots text-primary" aria-hidden="true"></i>
            <div class="flex-grow-1 text-break">
              <span class="fw-semibold">{{ row.total }} {{ row.total === 1 ? 'message' : 'messages' }}</span>
              <div class="small text-muted">Farms sent {{ row.byFarms }}, users sent {{ row.total - row.byFarms }}</div>
              <BButton size="sm" variant="link" class="p-0 text-decoration-none" :aria-expanded="expandedDays.has(row.day)" @click="toggle(row.day)">
                {{ expandedDays.has(row.day) ? 'Hide details' : 'Show details' }}
              </BButton>
              <ul v-if="expandedDays.has(row.day)" class="list-unstyled small mb-0 mt-2 ps-3 border-start">
                <li v-for="(c, i) in row.conversations" :key="i">
                  {{ c.from }} <i class="bi bi-arrow-right" role="img" aria-label="to"></i> {{ c.to }}<template v-if="c.aboutAd">, about an ad</template>: {{ c.count }}
                </li>
              </ul>
            </div>
            <span class="small text-muted text-nowrap">{{ formatDay(row.day) }}</span>
          </div>
        </template>
      </BCard>
    </div>
  </div>
</template>
