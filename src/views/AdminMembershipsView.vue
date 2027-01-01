<script setup lang="ts">
import { ref, computed, watch } from 'vue';
import { useStore } from 'vuex';
import { collection } from 'firebase/firestore';
import { readOnce } from '../firestoreReads';
import AdminDenied from '../components/AdminDenied.vue';
import { httpsCallable } from 'firebase/functions';
import { METHOD_LABELS, formatDay, formatMoney } from '../membership-format';
import {
  useToast, BAlert, BBadge, BButton, BCard, BFormCheckbox, BFormInput, BFormSelect, BModal, BSpinner
} from 'bootstrap-vue-next';
import { db, functions } from '../firebase';
import {
  MEMBERSHIP_FIRST_YEAR, PLAN_RATE_CENTS, activeEntries, isRecordableDay, membershipState, paymentPeriod, todayInConnecticut
} from '../shared-membership';
import type {
  Membership, MembershipLogEntry, MembershipPlan, MembershipRequest, MembershipState, PaymentMethod, ThankYouChannel
} from '../shared-membership';

// Everyone verified by hand before this page existed joined in the founding year.
const IMPORT_YEAR = 2026;

interface FarmRow {
  slug: string;
  name: string;
  verified: boolean;
  hasOwner: boolean;
  founderNumber: number | null;
  memberSince: number | null;
  membership: Membership | null;
  state: MembershipState;
}

const store = useStore();
const { create } = useToast();
const isAdmin = computed(() => store.getters.isAdmin);
// Refreshed on load and when a dialog opens, in case the tab stays open past midnight
const today = ref(todayInConnecticut());

const farms = ref<FarmRow[]>([]);
const isLoading = ref(true);
const loadError = ref('');

const fetchData = async () => {
  isLoading.value = true;
  loadError.value = '';
  today.value = todayInConnecticut();
  try {
    const [farmsSnap, membershipsSnap] = await Promise.all([
      readOnce(collection(db, 'directory_members')),
      readOnce(collection(db, 'memberships')),
    ]);
    const memberships = new Map(membershipsSnap.docs.map(d => [d.id, d.data() as Membership]));
    farms.value = farmsSnap.docs
      .filter(d => d.data().account?.status === 'published')
      .map(d => {
        const { account, profile } = d.data();
        const membership = memberships.get(d.id) ?? null;
        const verified = account.isVerified === true;
        return {
          slug: d.id,
          name: profile?.businessName || d.id,
          verified,
          hasOwner: !!account.ownerUid,
          founderNumber: account.foundingMember ?? null,
          memberSince: account.memberSince ?? null,
          membership,
          state: membershipState(membership, verified, today.value),
        };
      });
  } catch (e: any) {
    loadError.value = `Couldn't load memberships: ${e.message}`;
  } finally {
    isLoading.value = false;
  }
};
watch(isAdmin, (val) => { if (val) fetchData(); }, { immediate: true });

// --- List ---
const STATES: Record<MembershipState, { label: string; variant: 'success' | 'warning' | 'danger' | 'secondary' | 'info'; order: number }> = {
  lapsed: { label: 'Past grace period', variant: 'danger', order: 0 },
  overdue: { label: 'Overdue', variant: 'danger', order: 1 },
  'due-soon': { label: 'Due soon', variant: 'warning', order: 2 },
  'no-date': { label: 'Needs payment date', variant: 'info', order: 3 },
  current: { label: 'Current', variant: 'success', order: 4 },
  comp: { label: 'Comp', variant: 'success', order: 5 },
  none: { label: 'Not verified', variant: 'secondary', order: 6 },
};
const ATTENTION: MembershipState[] = ['lapsed', 'overdue', 'due-soon', 'no-date'];

type Filter = 'members' | 'attention' | 'all';
const filter = ref<Filter>('members');
const search = ref('');
const expanded = ref<string | null>(null);

const isMember = (f: FarmRow) => f.verified || !!f.membership;
const needsAttention = (f: FarmRow) => ATTENTION.includes(f.state) && f.verified;
const filters = computed(() => [
  { value: 'members' as const, label: 'Members', count: farms.value.filter(isMember).length },
  { value: 'attention' as const, label: 'Needs attention', count: farms.value.filter(needsAttention).length },
  { value: 'all' as const, label: 'All farms', count: farms.value.length },
]);

const shownFarms = computed(() => {
  const text = search.value.trim().toLowerCase();
  return farms.value
    .filter(f => filter.value === 'all' || (filter.value === 'members' ? isMember(f) : needsAttention(f)))
    .filter(f => !text || f.name.toLowerCase().includes(text))
    .sort((a, b) =>
      STATES[a.state].order - STATES[b.state].order
      || (a.membership?.paidThrough ?? '').localeCompare(b.membership?.paidThrough ?? '')
      || a.name.localeCompare(b.name));
});

// --- Formatting ---
const planLabel = (farm: FarmRow) => {
  const plan = farm.founderNumber ? 'founder' : farm.membership?.plan;
  if (!plan) return '';
  return `${plan === 'founder' ? 'Founder' : 'Standard'} · ${formatMoney(PLAN_RATE_CENTS[plan])}/yr`;
};

// Only while it is about the current due date; renewing makes it old news.
const reminderLabel = (farm: FarmRow) => {
  const reminder = farm.membership?.reminders?.filter(r => r.dueDate === farm.membership?.paidThrough).slice(-1)[0];
  if (!reminder) return '';
  return `Reminder sent ${formatDay(todayInConnecticut(new Date(reminder.sentAt)))}`;
};

const summary = (farm: FarmRow) => [
  planLabel(farm),
  farm.membership?.paidThrough && `Paid through ${formatDay(farm.membership.paidThrough)}`,
  farm.memberSince && `Member since ${farm.memberSince}`,
  reminderLabel(farm),
].filter(Boolean).join(' · ');

const history = (farm: FarmRow) => [...(farm.membership?.log ?? [])].reverse();
const entryTitle = (farm: FarmRow, entry: MembershipLogEntry) => {
  if (entry.type === 'imported') return 'Verified before tracking began';
  if (entry.type === 'comp') return 'Free membership';
  if (entry.type === 'removed') return 'Verification removed';
  if (entry.before.paidThrough && entry.periodStart === entry.before.paidThrough) return 'Renewed';
  const paidBefore = activeEntries(farm.membership)
    .some(e => e.type === 'payment' && e.recordedAt < entry.recordedAt);
  return paidBefore ? 'Rejoined' : 'First payment';
};
const thankYouLabel = (sent: ThankYouChannel[]) => {
  if (!sent.length) return 'Thank-you not sent';
  return sent.length === 2 ? 'Thank-you sent by email and chat' : `Thank-you sent by ${sent[0]} only`;
};
const latestEntryId = (farm: FarmRow) => activeEntries(farm.membership).slice(-1)[0]?.id;

// --- Saving ---
const updateMembership = httpsCallable<MembershipRequest, { applied: boolean; thankYou?: ThankYouChannel[] }>(functions, 'updateMembership');
const isSaving = ref(false);
const saveError = ref('');

const save = async (request: MembershipRequest, done: string): Promise<boolean> => {
  isSaving.value = true;
  saveError.value = '';
  try {
    const { thankYou } = (await updateMembership(request)).data;
    create?.({
      body: thankYou ? `${done} ${thankYouLabel(thankYou)}.` : done,
      variant: thankYou && thankYou.length < 2 ? 'warning' : 'success',
    });
    await fetchData();
    return true;
  } catch (e: any) {
    saveError.value = e.message;
    return false;
  } finally {
    isSaving.value = false;
  }
};

// Record a payment or a comp
const showRecord = ref(false);
const recordFarm = ref<FarmRow | null>(null);
const blankForm = () => ({
  entryId: crypto.randomUUID() as string,
  kind: 'payment' as 'payment' | 'comp',
  date: today.value,
  plan: '' as MembershipPlan | '',
  amount: '' as string | number,
  method: '' as PaymentMethod | '',
  reference: '',
  note: '',
  thankYou: true,
});
const form = ref(blankForm());

const openRecord = (farm: FarmRow) => {
  recordFarm.value = farm;
  today.value = todayInConnecticut();
  // The entry id is fixed per dialog, so a double click or a retry can't record it twice.
  form.value = blankForm();
  form.value.plan = farm.founderNumber ? 'founder' : farm.membership?.plan ?? '';
  // Backfilling: today is almost never the right date, so make the admin enter it.
  // Old payments don't need a thank-you either.
  if (farm.state === 'no-date') Object.assign(form.value, { date: '', thankYou: false });
  saveError.value = '';
  showRecord.value = true;
};
const planLocked = computed(() => !!recordFarm.value?.founderNumber || recordFarm.value?.membership?.plan === 'founder');
// Watch the form too: a new dialog can open on the same plan as the last one.
watch([form, () => form.value.plan], ([, plan]) => {
  if (plan) form.value.amount = (PLAN_RATE_CENTS[plan] / 100).toFixed(2);
});

const dateOk = computed(() => isRecordableDay(form.value.date, today.value));
const period = computed(() =>
  dateOk.value ? paymentPeriod(recordFarm.value?.membership?.paidThrough ?? null, form.value.date) : null);
// Why a thank-you can't go out, or '' if it can
const noThankYou = computed(() => {
  if (!recordFarm.value?.hasOwner) return 'no one has claimed this farm yet';
  if (period.value && period.value.end < today.value) return 'this payment has already run out';
  return '';
});
const amountCents = computed(() => Math.round(Number(form.value.amount) * 100));
const canRecord = computed(() =>
  dateOk.value && !!form.value.plan
  && (form.value.kind === 'comp' || (amountCents.value > 0 && !!form.value.method)));

const submitRecord = async () => {
  const farm = recordFarm.value;
  const { entryId, kind, date, plan, method, reference, note } = form.value;
  const thankYou = form.value.thankYou && !noThankYou.value;
  if (!farm || !canRecord.value || !plan || isSaving.value) return;
  const base = { slug: farm.slug, entryId, date, plan, note };
  let ok = false;
  if (kind === 'comp') {
    ok = await save({ ...base, action: 'comp' }, `${farm.name} now has a free membership.`);
  } else if (method) {
    ok = await save({ ...base, action: 'payment', amountCents: amountCents.value, method, reference, thankYou }, `Payment recorded for ${farm.name}.`);
  }
  if (ok) showRecord.value = false;
};

// Remove verification or undo the latest entry
const showConfirm = ref(false);
const confirming = ref<{ farm: FarmRow; action: 'remove' | 'undo'; entryId: string } | null>(null);
const confirmNote = ref('');
const undoWasThanked = computed(() =>
  !!confirming.value?.farm.membership?.log.find(e => e.id === confirming.value?.entryId)?.thankYou?.length);
const openConfirm = (farm: FarmRow, action: 'remove' | 'undo') => {
  confirming.value = { farm, action, entryId: action === 'undo' ? latestEntryId(farm)! : crypto.randomUUID() };
  confirmNote.value = '';
  saveError.value = '';
  showConfirm.value = true;
};
const submitConfirm = async () => {
  if (!confirming.value || isSaving.value) return;
  const { farm, action, entryId } = confirming.value;
  const ok = await save(
    { slug: farm.slug, entryId, action, note: confirmNote.value },
    action === 'undo' ? `Undid the last entry for ${farm.name}.` : `${farm.name} is no longer verified.`
  );
  if (ok) showConfirm.value = false;
};

// One-time backfill of farms verified before this page existed
const toImport = computed(() => farms.value.filter(f => f.verified && activeEntries(f.membership).length === 0));
const isImporting = ref(false);
const importError = ref('');
const runImport = async () => {
  if (isImporting.value) return;
  isImporting.value = true;
  importError.value = '';
  const failed: string[] = [];
  for (const farm of toImport.value) {
    try {
      await updateMembership({ slug: farm.slug, entryId: crypto.randomUUID(), action: 'import', memberSince: IMPORT_YEAR });
    } catch (e: any) {
      failed.push(`${farm.name} (${e.message})`);
    }
  }
  if (failed.length) importError.value = `Not set up: ${failed.join(', ')}. You can run this again safely.`;
  await fetchData();
  isImporting.value = false;
};
</script>

<template>
  <div class="container py-4">
    <AdminDenied v-if="!isAdmin" />

    <div v-else>
      <div class="d-flex justify-content-between align-items-center mb-4">
        <h2 class="fw-bold text-primary mb-0">Memberships</h2>
        <BButton @click="fetchData" variant="outline-primary" size="sm" :disabled="isLoading">
          <i class="bi bi-arrow-clockwise"></i> Refresh
        </BButton>
      </div>

      <BAlert :model-value="!!loadError" variant="danger">{{ loadError }}</BAlert>
      <BAlert :model-value="!!importError" variant="danger">{{ importError }}</BAlert>

      <div v-if="isLoading && farms.length === 0" class="text-center py-5"><BSpinner variant="primary" /></div>

      <template v-else-if="farms.length">
        <div v-if="toImport.length || isImporting" class="alert alert-info d-flex flex-wrap align-items-center justify-content-between gap-3" data-test="import">
          <div>
            <strong>{{ toImport.length }} verified {{ toImport.length === 1 ? 'farm has' : 'farms have' }} no membership record.</strong>
            <div class="small">This starts their history and shows "Member since {{ IMPORT_YEAR }}" on their profiles. Due dates stay blank until you record each payment.</div>
          </div>
          <BButton variant="primary" size="sm" :disabled="isImporting" @click="runImport">
            <BSpinner v-if="isImporting" small class="me-1" />Set up existing members
          </BButton>
        </div>

        <div class="d-flex flex-wrap gap-2 mb-3">
          <div class="btn-group btn-group-sm" role="group" aria-label="Filter farms">
            <button
              v-for="f in filters" :key="f.value" type="button" class="btn"
              :class="filter === f.value ? 'btn-primary' : 'btn-outline-primary'"
              :aria-pressed="filter === f.value"
              @click="filter = f.value"
            >{{ f.label }} ({{ f.count }})</button>
          </div>
          <BFormInput v-model="search" type="search" size="sm" class="search-box" placeholder="Search by farm name" aria-label="Search farms" />
        </div>

        <BCard no-body class="border-0 shadow-sm">
          <div v-if="shownFarms.length === 0" class="text-center text-muted py-4">
            {{ search.trim() ? 'No matches.' : 'Nothing here.' }}
          </div>
          <div v-for="farm in shownFarms" :key="farm.slug" class="border-bottom p-3" :data-test="`farm-${farm.slug}`">
            <div class="d-flex flex-wrap align-items-center gap-2">
              <div class="flex-grow-1">
                <router-link :to="`/directory/${farm.slug}`" class="fw-semibold text-decoration-none">{{ farm.name }}</router-link>
                <BBadge :variant="STATES[farm.state].variant" class="ms-2">{{ STATES[farm.state].label }}</BBadge>
                <BBadge v-if="farm.membership && !farm.verified && farm.state !== 'none'" variant="secondary" class="ms-1">Badge off</BBadge>
                <div class="small text-muted">{{ summary(farm) }}</div>
              </div>
              <BButton v-if="farm.membership?.log.length" size="sm" variant="link" class="text-decoration-none"
                :aria-expanded="expanded === farm.slug"
                @click="expanded = expanded === farm.slug ? null : farm.slug">
                History <i class="bi" :class="expanded === farm.slug ? 'bi-chevron-up' : 'bi-chevron-down'"></i>
              </BButton>
              <BButton size="sm" variant="outline-primary" @click="openRecord(farm)">Record payment</BButton>
            </div>

            <div v-if="expanded === farm.slug" class="mt-3 ps-3 border-start">
              <div v-for="entry in history(farm)" :key="entry.id" class="small mb-2" :class="{ 'text-muted': entry.undoneAt }">
                <span :class="{ 'text-decoration-line-through': entry.undoneAt }">
                  <strong>{{ formatDay(entry.date) }}</strong> · {{ entryTitle(farm, entry) }}<template v-if="entry.type === 'payment'">
                    · {{ formatMoney(entry.amountCents!) }} by {{ METHOD_LABELS[entry.method!] }}
                    · covers {{ formatDay(entry.periodStart!) }} to {{ formatDay(entry.periodEnd!) }}</template>
                </span>
                <span v-if="entry.undoneAt"> (undone)</span>
                <div v-if="entry.reference || entry.note" class="text-muted">
                  {{ [entry.reference && `Ref: ${entry.reference}`, entry.note].filter(Boolean).join(' · ') }}
                </div>
                <div v-if="entry.thankYou" class="text-muted" data-test="thank-you">{{ thankYouLabel(entry.thankYou) }}</div>
              </div>
              <div class="d-flex gap-3">
                <BButton v-if="latestEntryId(farm)" size="sm" variant="link" class="p-0" @click="openConfirm(farm, 'undo')">Undo last entry</BButton>
                <BButton v-if="farm.verified" size="sm" variant="link" class="p-0 text-danger" @click="openConfirm(farm, 'remove')">Remove verification</BButton>
              </div>
            </div>
          </div>
        </BCard>
      </template>
    </div>

    <BModal v-model="showRecord" :title="`Record membership: ${recordFarm?.name ?? ''}`" no-footer>
      <form @submit.prevent="submitRecord">
        <BAlert :model-value="!!saveError" variant="danger">{{ saveError }}</BAlert>
        <div class="mb-3">
          <label class="form-label small" for="m-kind">Type</label>
          <BFormSelect id="m-kind" v-model="form.kind" :options="[{ value: 'payment', text: 'Payment (12 months)' }, { value: 'comp', text: 'Free, never expires' }]" />
        </div>
        <div class="row">
          <div class="col-6 mb-3">
            <label class="form-label small" for="m-date">{{ form.kind === 'payment' ? 'Date paid' : 'Start date' }}</label>
            <BFormInput id="m-date" v-model="form.date" type="date" :min="`${MEMBERSHIP_FIRST_YEAR}-01-01`" :max="today" required />
          </div>
          <div class="col-6 mb-3">
            <label class="form-label small" for="m-plan">Plan</label>
            <BFormSelect id="m-plan" v-model="form.plan" :disabled="planLocked"
              :options="[{ value: '', text: 'Choose...', disabled: true }, { value: 'founder', text: 'Founder ($25)' }, { value: 'standard', text: 'Standard ($49)' }]" />
          </div>
        </div>
        <template v-if="form.kind === 'payment'">
          <div class="row">
            <div class="col-6 mb-3">
              <label class="form-label small" for="m-amount">Amount ($)</label>
              <BFormInput id="m-amount" v-model="form.amount" type="number" min="0.01" max="1000" step="0.01" required />
            </div>
            <div class="col-6 mb-3">
              <label class="form-label small" for="m-method">Paid by</label>
              <BFormSelect id="m-method" v-model="form.method"
                :options="[{ value: '', text: 'Choose...', disabled: true }, ...Object.entries(METHOD_LABELS).map(([value, text]) => ({ value, text }))]" />
            </div>
          </div>
          <div class="mb-3">
            <label class="form-label small" for="m-ref">Transaction ID (optional)</label>
            <BFormInput id="m-ref" v-model="form.reference" maxlength="500" />
          </div>
        </template>
        <div class="mb-3">
          <label class="form-label small" for="m-note">Note (optional, only admins see it)</label>
          <BFormInput id="m-note" v-model="form.note" maxlength="500" />
        </div>
        <BFormCheckbox v-if="form.kind === 'payment'" id="m-thanks" class="mb-3"
          :model-value="form.thankYou && !noThankYou" :disabled="!!noThankYou"
          @update:model-value="form.thankYou = !!$event">
          Thank the owner by email and chat
          <span v-if="noThankYou" class="text-muted">({{ noThankYou }})</span>
        </BFormCheckbox>
        <p v-if="form.kind === 'payment' && period" class="small text-muted" data-test="period">
          Covers {{ formatDay(period.start) }} to {{ formatDay(period.end) }}.
          <strong v-if="recordFarm?.membership?.comp">This ends their free membership.</strong>
        </p>
        <div class="d-flex justify-content-end gap-2">
          <BButton variant="outline-secondary" @click="showRecord = false">Cancel</BButton>
          <BButton type="submit" variant="primary" :disabled="!canRecord || isSaving">
            <BSpinner v-if="isSaving" small class="me-1" />{{ form.kind === 'payment' ? 'Record payment' : 'Save free membership' }}
          </BButton>
        </div>
      </form>
    </BModal>

    <BModal v-model="showConfirm" :title="confirming?.action === 'undo' ? 'Undo last entry?' : 'Remove verification?'" no-footer>
      <BAlert :model-value="!!saveError" variant="danger">{{ saveError }}</BAlert>
      <p v-if="confirming?.action === 'undo'">
        {{ confirming.farm.name }} goes back to how it was before this entry, including its badge. The entry stays in the history, marked as undone.
        <strong v-if="undoWasThanked">They were already thanked for it, so let them know.</strong>
      </p>
      <template v-else-if="confirming">
        <p>{{ confirming.farm.name }} loses its badge, contact links and extra classified posts right away. Any paid time left is cleared. You can undo this.</p>
        <label class="form-label small" for="m-remove-note">Reason (optional, only admins see it)</label>
        <BFormInput id="m-remove-note" v-model="confirmNote" maxlength="500" class="mb-3" />
      </template>
      <div class="d-flex justify-content-end gap-2">
        <BButton variant="outline-secondary" @click="showConfirm = false">Cancel</BButton>
        <BButton :variant="confirming?.action === 'undo' ? 'primary' : 'danger'" :disabled="isSaving" @click="submitConfirm">
          <BSpinner v-if="isSaving" small class="me-1" />{{ confirming?.action === 'undo' ? 'Undo entry' : 'Remove verification' }}
        </BButton>
      </div>
    </BModal>
  </div>
</template>

<style scoped>
.search-box { max-width: 260px; }
</style>
