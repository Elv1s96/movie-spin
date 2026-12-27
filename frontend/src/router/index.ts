import { createRouter, createWebHistory } from 'vue-router'
import { useAuthStore } from '../stores/auth'
import type { ModuleKey } from '../types'

declare module 'vue-router' {
  interface RouteMeta {
    public?: boolean
    /** Маршрут відкритий лише тим, кому ввімкнено цей модуль. */
    module?: ModuleKey
    /** Лише для адмінів. */
    admin?: boolean
  }
}

const router = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: '/login',
      name: 'login',
      component: () => import('../views/AuthView.vue'),
      meta: { public: true },
    },
    {
      path: '/',
      name: 'wheels',
      component: () => import('../views/WheelsView.vue'),
      meta: { module: 'movies' },
    },
    {
      path: '/movies',
      name: 'movies',
      component: () => import('../views/MoviesView.vue'),
      meta: { module: 'movies' },
    },
    {
      path: '/genres',
      name: 'genres',
      component: () => import('../views/GenresView.vue'),
      meta: { module: 'movies' },
    },
    // Публічний перегляд чужої бібліотеки по токену «Поділитися».
    // Лише список + фільтри; жодних дій над фільмами тут немає.
    {
      path: '/shared/:token',
      name: 'shared',
      component: () => import('../views/SharedMoviesView.vue'),
      meta: { public: true },
    },
    // Бінго без реєстрації: створення дошки й сама дошка за посиланням.
    // Табличка й закреслення кожного відвідувача живуть у його localStorage.
    {
      path: '/bingo',
      name: 'bingo',
      component: () => import('../views/BingoCreateView.vue'),
      meta: { public: true },
    },
    {
      path: '/bingo/:token',
      name: 'bingo-board',
      component: () => import('../views/BingoBoardView.vue'),
      meta: { public: true },
    },
    // Переклад субтитрів через Gemini — лише для тих, хто ввійшов (ключ платний).
    {
      path: '/subtitles',
      name: 'subtitles',
      component: () => import('../views/SubtitlesView.vue'),
      meta: { module: 'subtitles' },
    },
    // Картки для вивчення англійської: пул слів і гра на повторення.
    {
      path: '/cards',
      name: 'cards',
      component: () => import('../views/CardsView.vue'),
      meta: { module: 'cards' },
    },
    {
      path: '/cards/game',
      name: 'cards-game',
      component: () => import('../views/CardsGameView.vue'),
      meta: { module: 'cards' },
    },
    // Тексти пісень із перекладом; слова з тексту прив'язуються до карток.
    {
      path: '/songs',
      name: 'songs',
      component: () => import('../views/SongsView.vue'),
      meta: { module: 'songs' },
    },
    {
      path: '/songs/:id',
      name: 'song',
      component: () => import('../views/SongView.vue'),
      meta: { module: 'songs' },
    },
    {
      path: '/wheels/:id',
      name: 'wheel',
      component: () => import('../views/WheelView.vue'),
      meta: { module: 'movies' },
    },
    {
      path: '/admin',
      name: 'admin',
      component: () => import('../views/AdminView.vue'),
      meta: { admin: true },
    },
    // Сюди потрапляє той, кому не ввімкнено жодного модуля.
    {
      path: '/no-access',
      name: 'no-access',
      component: () => import('../views/NoAccessView.vue'),
    },
  ],
})

// Перша сторінка, яку юзер може відкрити: за порядком пунктів меню.
const HOMES: [ModuleKey, string][] = [
  ['movies', 'wheels'],
  ['subtitles', 'subtitles'],
  ['cards', 'cards'],
  ['songs', 'songs'],
  ['bingo', 'bingo'],
]
function homeRoute(auth: ReturnType<typeof useAuthStore>) {
  const home = HOMES.find(([key]) => auth.hasModule(key))
  return { name: home ? home[1] : 'no-access' }
}

router.beforeEach((to) => {
  const auth = useAuthStore()
  if (!to.meta.public && !auth.isAuthed) {
    return { name: 'login' }
  }
  if (to.name === 'login' && auth.isAuthed) {
    return homeRoute(auth)
  }
  if (!auth.isAuthed) return
  // Вимкнений модуль або чужа адмінка — ведемо на першу доступну сторінку.
  if (to.meta.module && !auth.hasModule(to.meta.module)) return homeRoute(auth)
  if (to.meta.admin && !auth.isAdmin) return homeRoute(auth)
  if (to.name === 'no-access' && homeRoute(auth).name !== 'no-access') return homeRoute(auth)
})

export default router
