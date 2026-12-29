<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { BButton, BFormInput, BModal } from 'bootstrap-vue-next';
import { trackEvent } from '../firebase';

const props = defineProps<{
  name: string;
  link: string;
  /** Identifies the shared item in the "share" analytics event. */
  eventParams: Record<string, string>;
}>();
const show = defineModel<boolean>({ required: true });

const facebookLink = computed(() =>
  `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(props.link)}`
);
const copyState = ref<'idle' | 'copied' | 'failed'>('idle');

watch(show, () => { copyState.value = 'idle'; });

const trackShare = (method: string) => trackEvent('share', { method, ...props.eventParams });

const copyLink = async () => {
  try {
    await navigator.clipboard.writeText(props.link);
    copyState.value = 'copied';
    trackShare('copy_link');
  } catch {
    copyState.value = 'failed';
  }
};
</script>

<template>
  <BModal v-model="show" :title="`Share ${name}`" centered no-footer>
    <slot />

    <div class="input-group">
      <BFormInput :model-value="link" readonly aria-label="Link to this page" @focus="($event.target as HTMLInputElement).select()" />
      <BButton :variant="copyState === 'copied' ? 'success' : 'primary'" @click="copyLink">
        <i class="bi me-1" :class="copyState === 'copied' ? 'bi-check-lg' : 'bi-clipboard'"></i>{{ copyState === 'copied' ? 'Copied' : 'Copy link' }}
      </BButton>
    </div>
    <div v-if="copyState === 'failed'" class="small text-danger mt-1" role="alert">
      Couldn't copy. Select the link above and copy it yourself.
    </div>

    <div class="d-grid gap-2 mt-3">
      <a
        :href="facebookLink"
        target="_blank"
        rel="noopener"
        data-trusted
        class="btn btn-facebook text-white"
        @click="trackShare('facebook')"
      >
        <i class="bi bi-facebook me-2"></i>Share on Facebook
      </a>
      <slot name="actions" />
    </div>
  </BModal>
</template>
