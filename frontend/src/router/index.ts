import { createRouter, createWebHistory } from 'vue-router'
import { useAuthStore } from '../stores/auth'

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
    },
    {
      path: '/movies',
      name: 'movies',
      component: () => import('../views/MoviesView.vue'),
    },
    {
      path: '/genres',
      name: 'genres',
      component: () => import('../views/GenresView.vue'),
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
    },
    // Картки для вивчення англійської: пул слів і гра на повторення.
    {
      path: '/cards',
      name: 'cards',
      component: () => import('../views/CardsView.vue'),
    },
    {
      path: '/cards/game',
      name: 'cards-game',
      component: () => import('../views/CardsGameView.vue'),
    },
    {
      path: '/wheels/:id',
      name: 'wheel',
      component: () => import('../views/WheelView.vue'),
    },
  ],
})

router.beforeEach((to) => {
  const auth = useAuthStore()
  if (!to.meta.public && !auth.isAuthed) {
    return { name: 'login' }
  }
  if (to.name === 'login' && auth.isAuthed) {
    return { name: 'wheels' }
  }
})

export default router
