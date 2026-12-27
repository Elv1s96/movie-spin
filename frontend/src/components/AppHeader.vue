<script setup lang="ts">
// Спільний верхній бар для всіх сторінок із навігацією.
// Активний пункт підсвічує сам vue-router через .router-link-active.
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAuthStore } from '../stores/auth'

const auth = useAuthStore()
const router = useRouter()
const route = useRoute()

// /bingo і /bingo/:token — різні маршрути, тож router-link-active сам не
// підсвітить пункт на сторінці дошки. Вмикаємо його за шляхом.
const inBingo = computed(() => route.path === '/bingo' || route.path.startsWith('/bingo/'))

// «Картки» — випадний список із двох сторінок. Меню малюємо в <body> з
// фіксованими координатами: на телефоні навігація гортається вбік
// (overflow-x), і вкладений у неї список обрізався б.
const inCards = computed(() => route.path === '/cards' || route.path.startsWith('/cards/'))
// /songs і /songs/:id — теж різні маршрути.
const inSongs = computed(() => route.path === '/songs' || route.path.startsWith('/songs/'))
const cardsOpen = ref(false)
const cardsBtn = ref<HTMLButtonElement | null>(null)
const cardsMenu = ref<HTMLElement | null>(null)
const menuPos = reactive({ left: 0, top: 0 })

async function toggleCards() {
  if (cardsOpen.value) return closeCards()
  const r = cardsBtn.value?.getBoundingClientRect()
  if (!r) return
  menuPos.top = r.bottom + 10
  menuPos.left = Math.max(8, Math.min(r.left, window.innerWidth - 188))
  cardsOpen.value = true
  await nextTick()
  cardsMenu.value?.querySelector<HTMLElement>('a')?.focus()
}
function closeCards(refocus = false) {
  if (!cardsOpen.value) return
  cardsOpen.value = false
  if (refocus) cardsBtn.value?.focus()
}
function onPointerDown(e: PointerEvent) {
  const t = e.target as Node
  if (cardsBtn.value?.contains(t) || cardsMenu.value?.contains(t)) return
  closeCards()
}
function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') closeCards(true)
}
const onViewportChange = () => closeCards()

watch(() => route.fullPath, () => closeCards())
onMounted(() => {
  document.addEventListener('pointerdown', onPointerDown)
  document.addEventListener('keydown', onKeydown)
  window.addEventListener('resize', onViewportChange)
})
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onPointerDown)
  document.removeEventListener('keydown', onKeydown)
  window.removeEventListener('resize', onViewportChange)
})

function logout() {
  auth.logout()
  router.push({ name: 'login' })
}
</script>

<template>
  <header class="topbar">
    <div class="brand">Кінолесо<span>.</span></div>
    <nav class="nav" @scroll.passive="closeCards()">
      <template v-if="auth.hasModule('movies')">
        <router-link :to="{ name: 'wheels' }">Колеса</router-link>
        <router-link :to="{ name: 'movies' }">Мої фільми</router-link>
        <router-link :to="{ name: 'genres' }">Жанри</router-link>
      </template>
      <router-link
        v-if="auth.hasModule('bingo')"
        :to="{ name: 'bingo' }"
        :class="{ 'router-link-active': inBingo }"
        :aria-current="inBingo ? 'page' : undefined"
      >Бінго</router-link>
      <router-link v-if="auth.hasModule('subtitles')" :to="{ name: 'subtitles' }">Субтитри</router-link>
      <button
        v-if="auth.hasModule('cards')"
        ref="cardsBtn" type="button" class="nav-drop" :class="{ active: inCards, open: cardsOpen }"
        aria-haspopup="true" :aria-expanded="cardsOpen" @click="toggleCards"
      >
        Картки
        <svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true"><path d="M2 4l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
      </button>
      <router-link
        v-if="auth.hasModule('songs')"
        :to="{ name: 'songs' }"
        :class="{ 'router-link-active': inSongs }"
        :aria-current="inSongs ? 'page' : undefined"
      >Пісні</router-link>
      <router-link v-if="auth.isAdmin" :to="{ name: 'admin' }">Адмінка</router-link>
    </nav>
    <Teleport to="body">
      <div
        v-if="cardsOpen" ref="cardsMenu" class="nav-menu"
        :style="{ left: `${menuPos.left}px`, top: `${menuPos.top}px` }"
      >
        <router-link :to="{ name: 'cards' }" @click="closeCards()">Слова</router-link>
        <router-link :to="{ name: 'cards-game' }" @click="closeCards()">Гра</router-link>
      </div>
    </Teleport>
    <div class="right">
      <span class="who">{{ auth.user?.email }}</span>
      <button class="btn btn-ghost btn-sm" @click="logout">Вийти</button>
    </div>
  </header>
</template>

<style scoped>
.topbar {
  display: flex; align-items: center; gap: 34px;
  padding: 18px 32px;
  position: sticky; top: 0; z-index: 20;
  background: linear-gradient(180deg, rgba(10, 5, 26, 0.92) 0%, rgba(10, 5, 26, 0.62) 100%);
  backdrop-filter: blur(14px);
  border-bottom: 1px solid var(--line-soft);
  box-shadow: 0 1px 0 rgba(34, 224, 255, 0.14), 0 10px 30px rgba(0, 0, 0, 0.45);
}
.brand {
  font-size: 19px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.24em;
  color: var(--accent-2);
  text-shadow: 0 0 10px rgba(34, 224, 255, 0.6), 0 0 26px rgba(34, 224, 255, 0.3);
}
.brand span { color: var(--accent); text-shadow: 0 0 10px rgba(255, 45, 149, 0.7); }
.nav { display: flex; gap: 26px; }
.nav a {
  white-space: nowrap;
  text-decoration: none; color: var(--ink-muted);
  font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.16em;
  padding-bottom: 4px; border-bottom: 2px solid transparent;
  transition: color 0.18s, border-color 0.18s, text-shadow 0.18s;
}
.nav a:hover { color: var(--accent-2); text-shadow: 0 0 10px rgba(34, 224, 255, 0.5); }
.nav a.router-link-active {
  color: var(--accent); border-color: var(--accent);
  text-shadow: 0 0 12px rgba(255, 45, 149, 0.6);
}
/* Пункт-кнопка з випадним списком виглядає як звичайне посилання меню. */
.nav-drop {
  display: inline-flex; align-items: center; gap: 6px; white-space: nowrap;
  background: none; border: none; border-bottom: 2px solid transparent; cursor: pointer;
  padding: 0 0 4px; color: var(--ink-muted);
  font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.16em;
  transition: color 0.18s, border-color 0.18s, text-shadow 0.18s;
}
.nav-drop svg { transition: transform 0.18s; }
.nav-drop.open svg { transform: rotate(180deg); }
.nav-drop:hover, .nav-drop.open { color: var(--accent-2); text-shadow: 0 0 10px rgba(34, 224, 255, 0.5); }
.nav-drop.active {
  color: var(--accent); border-color: var(--accent);
  text-shadow: 0 0 12px rgba(255, 45, 149, 0.6);
}
.nav-menu {
  position: fixed; z-index: 40; min-width: 180px;
  display: flex; flex-direction: column; padding: 6px;
  border: 1.5px solid var(--line); border-radius: 12px;
  background: rgba(16, 9, 36, 0.97);
  box-shadow: 0 0 24px -8px var(--accent-3), 0 16px 40px rgba(0, 0, 0, 0.6);
}
.nav-menu a {
  padding: 10px 12px; border-radius: 8px; text-decoration: none;
  color: var(--ink-dim);
  font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.16em;
  transition: color 0.18s, background 0.18s;
}
.nav-menu a:hover, .nav-menu a:focus-visible { color: var(--accent-2); background: rgba(34, 224, 255, 0.08); outline: none; }
.nav-menu a.router-link-exact-active { color: var(--accent); background: rgba(255, 45, 149, 0.1); }

.right { margin-left: auto; display: flex; align-items: center; gap: 14px; min-width: 0; }
.right .btn { flex: 0 0 auto; }
/* Довгий e-mail обрізаємо: із сімома пунктами меню він виштовхував «Вийти» за екран. */
.who {
  font-size: 12px; color: var(--ink-faint); letter-spacing: 0.04em;
  min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}

@media (max-width: 720px) {
  .topbar { gap: 18px; padding: 14px 18px; flex-wrap: wrap; }
  .nav { gap: 16px; order: 3; width: 100%; overflow-x: auto; padding-top: 2px; }
  .brand { font-size: 16px; }
  .who { display: none; }
}
</style>
