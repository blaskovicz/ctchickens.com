<script setup lang="ts">
// A farm's membership card. Only its owner and admins see it.
import { computed, ref, watch } from 'vue';
import CopyButton from './CopyButton.vue';
import PaymentOption from './PaymentOption.vue';
import { fetchMemberships } from '../composables/useMemberships';
import { useSupport } from '../composables/useSupport';
import { METHOD_LABELS, formatDay, formatMoney } from '../membership-format';
import { PLAN_RATE_CENTS, isPaymentDue, paymentPeriod, todayInConnecticut } from '../shared-membership';
import type { MembershipSummary } from '../shared-membership';

const props = defineProps<{ slug: string; farmName: string; verified: boolean }>();
const { contactSupport } = useSupport();

const summary = ref<MembershipSummary | null>(null);
const failed = ref(false);
const today = ref(todayInConnecticut());

watch(() => [props.slug, props.verified], async () => {
  const slug = props.slug;
  summary.value = null;
  failed.value = false;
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

const heading = computed(() => {
  const m = summary.value;
  if (!m) return '';
  if (!props.verified) return m.payments.length ? "We'd love to have you back!" : '';
  if (m.comp) return 'Your membership is free';
  if (!m.paidThrough) return '';
  if (!paymentDue.value) return `You're all set through ${formatDay(m.paidThrough)}`;
  return m.paidThrough < today.value
    ? `Your membership was up for renewal on ${formatDay(m.paidThrough)}`
    : `Your membership is up for renewal on ${formatDay(m.paidThrough)}`;
});

const message = computed(() => {
  const m = summary.value;
  if (!m) return '';
  const founder = m.plan === 'founder';
  if (!props.verified) {
    return `Your membership has ended, but you can rejoin any time. It's ${rate.value} for the next 12 months${founder ? ', and your founder rate is still yours' : ''}.`;
  }
  if (m.comp) return "There's nothing to renew.";
  if (!paymentDue.value) return founder ? `Your founder rate is ${rate.value} a year, for life.` : `Your rate is ${rate.value} a year.`;
  return founder ? `Renew for another year at your founder rate of ${rate.value}.` : `Renew for another year for ${rate.value}.`;
});

const lastPayment = computed(() => {
  const last = summary.value?.payments[0]; // newest first
  if (!last) return '';
  const via = last.method === 'other' ? '' : ` via ${METHOD_LABELS[last.method]}`;
  return `Last membership payment: ${formatDay(last.date)}${via}.`;
});

const paymentNote = computed(() => {
  const year = paymentPeriod(summary.value?.paidThrough ?? null, today.value).start.slice(0, 4);
  return `${props.farmName} membership ${year}`;
});
// Lead with how they paid last time; it's the one we know works for them.
const payMethods = computed(() => {
  const last = summary.value?.payments[0]?.method;
  const all = ['venmo', 'paypal', 'zelle'] as const;
  const first = all.find(m => m === last) ?? 'venmo';
  return { first, others: all.filter(m => m !== first) };
});
const payment = computed(() => {
  const m = summary.value;
  if (!m?.payTo || !paymentDue.value) return null;
  return { payTo: m.payTo, amountCents: PLAN_RATE_CENTS[m.plan], note: paymentNote.value };
});
</script>

<template>
  <p v-if="failed && verified" class="small text-muted mb-4">Couldn't load your membership details. Refresh to try again.</p>
  <section v-else-if="summary && heading" class="farm-membership card shadow-sm mb-4 small text-dark" :class="{ 'border-warning': paymentDue }">
    <div class="card-body">
      <h6 class="fw-bold mb-1">{{ heading }}</h6>
      <p v-if="lastPayment" class="mb-1">{{ lastPayment }}</p>
      <p class="mb-2">{{ message }}</p>

      <template v-if="payment">
        <PaymentOption v-bind="payment" :method="payMethods.first" primary class="mb-2" />
        <p class="mb-3">
          Please ensure your farm name and year are present in the note: "{{ paymentNote }}" <CopyButton :text="paymentNote" />
        </p>
        <details class="mb-3">
          <summary>Other ways to pay</summary>
          <PaymentOption v-for="method in payMethods.others" :key="method" v-bind="payment" :method="method" class="mt-2 mb-0" />
        </details>
        <p class="mb-2">
          We'll update your membership within 1–2 business days of getting your payment.
          <a href="#" @click.prevent="contactSupport">Send us a message</a> if you need help.
        </p>
      </template>

      <div class="text-muted"><i class="bi bi-lock me-1"></i>Private to you</div>
    </div>
  </section>
</template>
