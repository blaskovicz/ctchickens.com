<script setup lang="ts">
import { ref, watch } from 'vue';

const props = defineProps<{ text: string }>();
const copied = ref(false);
watch(() => props.text, () => { copied.value = false; });

const copy = async () => {
  try {
    await navigator.clipboard.writeText(props.text);
    copied.value = true;
  } catch { /* the text is on screen to copy by hand */ }
};
</script>

<template>
  <button type="button" class="btn btn-sm btn-outline-secondary py-0 ms-1" @click="copy">{{ copied ? 'Copied' : 'Copy' }}</button>
</template>
