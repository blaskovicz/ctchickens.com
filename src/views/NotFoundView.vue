<script setup lang="ts">
import { BButton } from 'bootstrap-vue-next';
</script>

<template>
  <div class="container text-center py-5">
    <h1 class="display-6 fw-bold">Page not found</h1>
    <p class="lead">This page doesn't exist or has moved.</p>
    <BButton variant="primary" to="/">Go to the homepage</BButton>
  </div>
</template>
