<script setup lang="ts">
// Кореневий шелл — увесь UI живе в роутованих в'юшках. Поруч висить одне
// вікно підтвердження на весь застосунок (див. lib/confirm.ts).
import ConfirmDialog from './components/ConfirmDialog.vue'
</script>

<template>
  <router-view />
  <ConfirmDialog />
</template>
