<script setup lang="ts">
import { computed } from 'vue';
import { encode } from 'uqr';

const props = defineProps<{ url: string; small?: boolean }>();

// Small codes use less error correction, so their squares are bigger and easier to scan.
// The border is the blank margin scanners need around the code.
const qr = computed(() => encode(props.url, { ecc: props.small ? 'L' : 'M', border: 3 }));
const path = computed(() =>
  qr.value.data.flatMap((row, y) => row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : ''))).join('')
);
</script>

<template>
  <svg
    :viewBox="`0 0 ${qr.size} ${qr.size}`"
    role="img"
    :aria-label="`QR code for ${url.split('?')[0]}`"
    shape-rendering="crispEdges"
  >
    <rect width="100%" height="100%" fill="#fff" />
    <path :d="path" fill="#000" />
  </svg>
</template>
