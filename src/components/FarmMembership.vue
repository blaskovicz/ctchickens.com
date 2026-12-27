<script setup lang="ts">
// A farm's membership, shown inside the banners only its owner and admins see.
import { computed, ref, watch } from 'vue';
import { fetchMemberships } from '../composables/useMemberships';
import { useSupport } from '../composables/useSupport';
import { METHOD_LABELS, formatDay, formatMoney } from '../membership-format';
import { PLAN_RATE_CENTS, isPaymentDue, paymentPeriod, todayInConnecticut } from '../shared-membership';
import type { MembershipSummary } from '../shared-membership';

const props = defineProps<{ slug: string; farmName: string; verified: boolean }>();
const { contactSupport } = useSupport();

const summary = ref<MembershipSummary | null>(null);
const failed = ref(false);
const copied = ref('');
const today = ref(todayInConnecticut());

watch(() => [props.slug, props.verified], async () => {
  const slug = props.slug;
  summary.value = null;
  failed.value = false;
  copied.value = '';
  today.value = todayInConnecticut();
  try {
    const result = (await fetchMemberships([slug]))[slug];
    if (slug === props.slug) summary.value = result ?? null;
  } catch (err) {
    console.warn('Could not load membership:', err);
    if (slug === props.slug) failed.value = true;
  }
}, { immediate: true });

const rate = computed(() => summary.value ? formatMoney(PLAN_RATE_CENTS[summary.value.plan]) : '');
const paymentDue = computed(() => !!summary.value && isPaymentDue(summary.value, props.verified, today.value));

const status = computed(() => {
  const m = summary.value;
  if (!m) return '';
  if (!props.verified) return m.payments.length ? 'Your membership has ended' : '';
  if (m.comp) return 'Free membership';
  if (!m.paidThrough) return '';
  if (m.paidThrough < today.value) return `Your membership was due ${formatDay(m.paidThrough)}`;
  if (paymentDue.value) return `Your membership is due ${formatDay(m.paidThrough)}`;
  return `Paid through ${formatDay(m.paidThrough)} · ${rate.value}/yr`;
});

const paymentNote = computed(() => {
  const year = paymentPeriod(summary.value?.paidThrough ?? null, today.value).start.slice(0, 4);
  return `${props.farmName} membership ${year}`;
});
const venmoLink = computed(() => {
  const m = summary.value;
  if (!m?.payTo) return '';
  const amount = (PLAN_RATE_CENTS[m.plan] / 100).toFixed(2);
  return `https://venmo.com/${m.payTo.venmo}?txn=pay&amount=${amount}&note=${encodeURIComponent(paymentNote.value)}`;
});

const copy = async (text: string) => {
  try {
    await navigator.clipboard.writeText(text);
    copied.value = text;
  } catch { /* the text is on screen to copy by hand */ }
};
</script>

<template>
  <p v-if="failed && verified" class="small text-muted mb-2">Couldn't load your membership details. Refresh to try again.</p>
  <div v-else-if="summary && status" class="farm-membership small text-dark mb-2">
    <div class="fw-bold">{{ status }}</div>

    <div v-if="paymentDue" class="bg-white rounded border p-3 my-2">
      <p class="mb-2">
        {{ rate }} covers the next 12 months.
        <template v-if="summary.plan === 'founder'">That's your founder rate, for life.</template>
      </p>
      <p class="mb-2">
        Payment note: <strong>{{ paymentNote }}</strong>
        <button type="button" class="btn btn-sm btn-outline-secondary py-0 ms-1" @click="copy(paymentNote)">{{ copied === paymentNote ? 'Copied' : 'Copy' }}</button>
      </p>
      <a v-if="venmoLink" :href="venmoLink" target="_blank" rel="noopener" class="btn btn-sm btn-primary">
        Pay {{ rate }} with Venmo
      </a>
      <p v-if="summary.payTo" class="mb-0 mt-2">
        Or send {{ rate }} by PayPal or Zelle to <strong>{{ summary.payTo.email }}</strong>
        <button type="button" class="btn btn-sm btn-outline-secondary py-0 ms-1" @click="copy(summary.payTo.email)">{{ copied === summary.payTo.email ? 'Copied' : 'Copy' }}</button>
        with the payment note above.
      </p>
      <p class="mb-0 mt-2 text-muted">
        <template v-if="summary.payTo">Venmo: @{{ summary.payTo.venmo }}. </template>To pay another way,
        <a href="#" @click.prevent="contactSupport">contact support</a>. We'll update your membership once we see the payment.
      </p>
    </div>

    <details v-if="summary.payments.length">
      <summary>Payment history</summary>
      <ul class="list-unstyled mb-0 mt-1">
        <li v-for="(p, i) in summary.payments" :key="i">{{ formatDay(p.date) }} · {{ formatMoney(p.amountCents) }} · {{ METHOD_LABELS[p.method] }}</li>
      </ul>
    </details>
  </div>
</template>
