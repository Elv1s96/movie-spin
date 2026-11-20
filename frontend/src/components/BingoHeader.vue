<script setup lang="ts">
// Шапка сторінок Бінго (макет: design/bingo/components/Header.dc.html).
// Залогінений бачить звичну навігацію застосунку (AppHeader, де є пункт
// «Бінго»). Гість — лише логотип, як на публічній сторінці /shared/:token:
// посилань на розділи, куди його однаково не пустять без входу, не показуємо.
import AppHeader from './AppHeader.vue'
import { useAuthStore } from '../stores/auth'

const auth = useAuthStore()
</script>

<template>
  <AppHeader v-if="auth.isAuthed" />
  <header v-else class="topbar">
    <div class="brand">Кінолесо<span>.</span></div>
  </header>
</template>

<style scoped>
.topbar {
  display: flex; align-items: center; gap: 34px;
  padding: 18px 32px;
  position: sticky; top: 0; z-index: 20;
  background: linear-gradient(180deg, rgba(10, 5, 26, 0.92) 0%, rgba(10, 5, 26, 0.62) 100%);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  border-bottom: 1px solid var(--line-soft);
  box-shadow: 0 1px 0 rgba(34, 224, 255, 0.14), 0 10px 30px rgba(0, 0, 0, 0.45);
}
.brand {
  font-size: 19px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.24em;
  color: var(--accent-2); white-space: nowrap;
  text-shadow: 0 0 10px rgba(34, 224, 255, 0.6), 0 0 26px rgba(34, 224, 255, 0.3);
}
.brand span { color: var(--accent); text-shadow: 0 0 10px rgba(255, 45, 149, 0.7); }

@media (max-width: 720px) {
  .topbar { padding: 14px 18px; }
  .brand { font-size: 16px; }
}
</style>
