<script setup lang="ts">
// One way to pay for a membership: a pay link, or the address to send to for Zelle.
import { computed } from 'vue';
import CopyButton from './CopyButton.vue';
import { formatMoney } from '../membership-format';
import type { MembershipSummary } from '../shared-membership';

const props = defineProps<{
  method: 'venmo' | 'paypal' | 'zelle';
  payTo: NonNullable<MembershipSummary['payTo']>;
  amountCents: number;
  note: string;
  primary?: boolean;
}>();

const price = computed(() => formatMoney(props.amountCents));
const link = computed(() => {
  const amount = (props.amountCents / 100).toFixed(2);
  if (props.method === 'venmo') return `https://venmo.com/${props.payTo.venmo}?txn=pay&amount=${amount}&note=${encodeURIComponent(props.note)}`;
  return `https://paypal.me/${props.payTo.paypal}/${amount}USD`; // PayPal.Me links can't carry a note
});
</script>

<template>
  <p v-if="method === 'zelle'" :class="{ 'fs-6': primary }">
    <strong>Send {{ price }} by Zelle</strong> to {{ payTo.zelle }} <CopyButton :text="payTo.zelle" />
  </p>
  <p v-else>
    <a :href="link" target="_blank" rel="noopener" class="btn" :class="primary ? 'btn-primary' : 'btn-sm btn-outline-primary'">
      Pay {{ price }} with {{ method === 'venmo' ? 'Venmo' : 'PayPal' }}
    </a>
  </p>
</template>
