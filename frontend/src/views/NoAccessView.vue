<script setup lang="ts">
// Заглушка для акаунта, якому адмін не ввімкнув жодного модуля.
import AppHeader from '../components/AppHeader.vue'
</script>

<template>
  <div class="page">
    <AppHeader />
    <main class="wrap">
      <h1>Розділів поки немає</h1>
      <p>Для цього акаунта не ввімкнено жодного розділу. Звернися до адміна.</p>
    </main>
  </div>
</template>

<style scoped>
.page { min-height: 100vh; }
.wrap { max-width: 620px; margin: 0 auto; padding: 80px 32px; text-align: center; }
h1 { font-size: 26px; font-weight: 700; color: var(--accent-2); text-shadow: 0 0 18px rgba(34, 224, 255, 0.4); }
p { margin-top: 12px; font-size: 15px; color: var(--ink-muted); line-height: 1.55; }
</style>
