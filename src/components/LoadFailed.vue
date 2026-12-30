<script setup lang="ts">
import { BButton } from 'bootstrap-vue-next';

// A full reload, because a blocked or refused App Check script never recovers within the same page.
const retry = () => window.location.reload();
</script>

<template>
  <div class="text-center py-5" role="alert">
    <h2 class="h4 fw-bold">We couldn't load this</h2>
    <p class="text-muted">Check your connection and turn off any ad blocker, then try again.</p>
    <BButton variant="primary" @click="retry"><i class="bi bi-arrow-clockwise me-2"></i>Try Again</BButton>
  </div>
</template>
