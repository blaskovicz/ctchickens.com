<script setup lang="ts">
// With `readerName`, a read message shows that person's initial instead of the filled circle.
defineProps<{ read: boolean; readerName?: string }>();
</script>

<template>
  <span class="text-nowrap" data-testid="read-status">
    <span v-if="read && readerName" class="reader rounded-circle bg-primary text-white" aria-hidden="true">{{ readerName.substring(0, 1) }}</span>
    <i v-else :class="['bi', read ? 'bi-check-circle-fill' : 'bi-circle']" aria-hidden="true"></i>
    {{ read ? 'Read' : 'Sent' }}
  </span>
</template>

<style scoped>
.reader {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  font-size: 0.6rem;
  vertical-align: middle;
}
</style>
