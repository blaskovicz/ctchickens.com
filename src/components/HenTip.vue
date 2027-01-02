<script setup lang="ts">
import { onUnmounted, ref } from 'vue';
import { BTooltip } from 'bootstrap-vue-next';

// A small button that explains itself: while a mouse is over it, or for a few seconds after a tap, unless
// tapping it does something else. The tooltip's own way of watching for hovers closes it as soon as a finger lifts.
defineOptions({ inheritAttrs: false });
const props = defineProps<{ text: string; hoverOnly?: boolean }>();

const STAYS = 4_000;
const shown = ref(false);
let timer: ReturnType<typeof setTimeout> | undefined;
const hover = (over: boolean, event: PointerEvent) => {
  if (event.pointerType !== 'mouse') return;
  clearTimeout(timer);
  shown.value = over;
};
const tap = () => {
  if (props.hoverOnly) return;
  clearTimeout(timer);
  shown.value = true;
  timer = setTimeout(() => { shown.value = false; }, STAYS);
};
onUnmounted(() => clearTimeout(timer));
</script>

<template>
  <BTooltip v-model="shown" manual noninteractive placement="bottom">
    <template #target>
      <button
        :aria-label="text" v-bind="$attrs" type="button" class="btn btn-sm"
        @pointerenter="hover(true, $event)" @pointerleave="hover(false, $event)" @click="tap"
      ><slot></slot></button>
    </template>
    {{ text }}
  </BTooltip>
</template>
