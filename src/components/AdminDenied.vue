<script setup lang="ts">
import { useStore } from 'vuex';
import { BSpinner } from 'bootstrap-vue-next';
import LoadFailed from './LoadFailed.vue';

const store = useStore();
</script>

<template>
  <div v-if="!store.getters.authReady" class="text-center py-5"><BSpinner variant="primary" /></div>
  <!-- Signed in, but we couldn't load the account to see if it's an admin. -->
  <LoadFailed v-else-if="store.getters.isLoggedIn && !store.state.userData" />
  <div v-else class="alert alert-warning">Access Denied. Admin only.</div>
</template>
