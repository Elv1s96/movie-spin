<script setup lang="ts">
// Публічна сторінка чужої бібліотеки: відкривається по посиланню /shared/:token
// без логіну. За замовчуванням лише читання — список і фільтри.
// Якщо власник запустив сесію пропонування (suggest !== null), додається дія
// над фільмом, і вона залежить від режиму сесії:
//   • `once`  — «Запропонувати»: фільм займає хтось один, анонімно або з іменем;
//   • `votes` — «Голосувати»: за фільм може бути кілька голосів, і для цього
//     гість входить через Discord (реєструватися в застосунку не треба).
// Більше гість не може нічого, і бекенд по цих маршрутах теж нічого іншого
// не дозволить.
import { ref, computed, nextTick, onMounted, onUnmounted, watch } from 'vue'
import { useRoute } from 'vue-router'
import { http, apiError } from '../api/http'
import {
  captureGuestFromHash,
  guest,
  guestAuthHeader,
  guestLogin,
  guestLogout,
  loadGuest,
} from '../api/guest'
import type { PublicMovie, PublicSuggest, SuggestedEntry } from '../types'

const route = useRoute()

const token = String(route.params.token)

const movies = ref<PublicMovie[]>([])
const loading = ref(true)
const error = ref('')

// Стан пропонування; null — сесії немає, сторінка лише для перегляду.
const suggest = ref<PublicSuggest | null>(null)

// Фільтри — ті самі, що й у власній бібліотеці: пошук за назвою, жанри
// (усі обрані мають бути у фільмі), статус перегляду.
const searchQuery = ref('')
const filterGenres = ref<string[]>([])
const watchedFilter = ref<'all' | 'watched' | 'unwatched'>('all')
// Показується лише під час сесії пропонування.
const suggestFilter = ref<'all' | 'suggested' | 'free'>('all')

// Каталогу жанрів у гостя немає, тож збираємо їх із самих фільмів.
const allGenres = computed(() => {
  const names = new Set<string>()
  movies.value.forEach((m) => m.genres.forEach((g) => names.add(g)))
  return [...names].sort((a, b) => a.localeCompare(b, 'uk'))
})

const filteredMovies = computed(() => {
  const q = searchQuery.value.trim().toLowerCase()
  const gs = filterGenres.value
  const wf = watchedFilter.value
  // Поза сесією фільтр пропозицій не діє, навіть якщо в ньому лишилось значення.
  const sf = suggest.value ? suggestFilter.value : 'all'
  return movies.value.filter((m) => {
    if (q && !m.title.toLowerCase().includes(q)) return false
    if (gs.length && !gs.every((g) => m.genres.includes(g))) return false
    if (wf === 'watched' && !m.watched) return false
    if (wf === 'unwatched' && m.watched) return false
    if (sf === 'suggested' && !entries.value.has(m.id)) return false
    if (sf === 'free' && entries.value.has(m.id)) return false
    return true
  })
})

const filtersActive = computed(
  () =>
    !!searchQuery.value.trim() ||
    filterGenres.value.length > 0 ||
    watchedFilter.value !== 'all' ||
    (!!suggest.value && suggestFilter.value !== 'all'),
)

function toggleFilterGenre(name: string) {
  const i = filterGenres.value.indexOf(name)
  if (i >= 0) filterGenres.value.splice(i, 1)
  else filterGenres.value.push(name)
}
function clearFilters() {
  searchQuery.value = ''
  filterGenres.value = []
  watchedFilter.value = 'all'
  suggestFilter.value = 'all'
}

// Неоновий колір картки — стабільний за id, як і в «Моїх фільмах».
function neonClass(id: string): string {
  let h = 0
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) % 997
  return `n${h % 6}`
}

function fmtDate(iso: string | null): string {
  if (!iso) return ''
  return new Date(iso).toLocaleDateString('uk-UA', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
}

// ── Пропонування фільмів ────────────────────────────────────────────────────
// Режим `once`: гість натискає «Запропонувати» — бекенд створює запис
// пропозиції й кладе фільм у колесо власника. Скасувати пропозицію гість не
// може: прибрати фільм з колеса вміє лише власник у себе на сторінці колеса.
// Режим `votes`: див. блок «Голосування» нижче.

// Голосування вмикає власник у налаштуваннях сесії.
const voteMode = computed(() => suggest.value?.options.mode === 'votes')

// movieId → запис пропозиції (ім'я автора та/або голоси).
const entries = computed(() => {
  const map = new Map<string, SuggestedEntry>()
  suggest.value?.suggested.forEach((s) => map.set(s.movieId, s))
  return map
})

/** Скільки всього голосів у сесії — для рядка в банері. */
const totalVotes = computed(
  () => suggest.value?.suggested.reduce((n, s) => n + s.voters.length, 0) ?? 0,
)

function votesOf(movieId: string): number {
  return entries.value.get(movieId)?.voters.length ?? 0
}

function votersOf(movieId: string) {
  return entries.value.get(movieId)?.voters ?? []
}

/** Чи стоїть на фільмі саме мій голос — по id гостя, без окремого запиту. */
function votedByMe(movieId: string): boolean {
  const me = guest.value?.id
  return !!me && votersOf(movieId).some((v) => v.id === me)
}

// Один голос на сесію (multiVote вимкнено) — клік по іншому фільму переносить
// голос туди, тож кнопка на решті карток так і підписана.
const singleVote = computed(() => voteMode.value && suggest.value?.options.multiVote === false)

/** Фільм, на якому вже стоїть мій голос; null — я ще не голосував. */
const myVote = computed(() => {
  const me = guest.value?.id
  if (!me) return null
  return suggest.value?.suggested.find((s) => s.voters.some((v) => v.id === me))?.movieId ?? null
})

/** Підпис кнопки голосу — залежить від режиму й від того, чи я вже вибрав. */
function voteLabel(movieId: string): string {
  if (votedByMe(movieId)) return '✓ Мій голос'
  if (!guest.value) return 'Увійти й голосувати'
  if (singleVote.value && myVote.value) return '↪ Перенести голос'
  return '♥ Голосувати'
}

// Фільм, по якому зараз іде запит (пропозиція або голос) — блокує кнопку.
const busyId = ref<string | null>(null)
const suggestError = ref('')

// Ім'я гостя лишається в браузері, щоб не питати його на кожен фільм.
const GUEST_NAME_KEY = 'spin_guest_name'
const guestName = ref(localStorage.getItem(GUEST_NAME_KEY) ?? '')

// Фільм, що чекає на ввід імені (опція askName і ще не знаємо, хто це).
const namePrompt = ref<PublicMovie | null>(null)
const nameDraft = ref('')

const nameRequired = computed(() => suggest.value?.options.requireName === true)

function onSuggest(m: PublicMovie) {
  if (!suggest.value || entries.value.has(m.id) || busyId.value) return
  if (suggest.value.options.askName && !guestName.value.trim()) {
    nameDraft.value = guestName.value
    namePrompt.value = m
    return
  }
  sendSuggest(m)
}

function confirmName() {
  const m = namePrompt.value
  if (!m) return
  const name = nameDraft.value.trim()
  if (nameRequired.value && !name) return
  guestName.value = name
  if (name) localStorage.setItem(GUEST_NAME_KEY, name)
  namePrompt.value = null
  sendSuggest(m)
}

function closeNamePrompt() {
  namePrompt.value = null
}

const nameInput = ref<HTMLInputElement | null>(null)

watch(namePrompt, async (m) => {
  if (!m) return
  await nextTick()
  nameInput.value?.focus()
})

async function sendSuggest(m: PublicMovie) {
  busyId.value = m.id
  suggestError.value = ''
  try {
    const { data } = await http.post<PublicSuggest | null>(
      `/public/suggestions/${encodeURIComponent(token)}`,
      { movieId: m.id, guestName: guestName.value.trim() || undefined },
    )
    if (data) suggest.value = data
  } catch (e) {
    suggestError.value = apiError(e)
    // Найімовірніша причина — власник щойно закрив пропонування; підтягуємо
    // свіжий стан, щоб кнопки зникли самі.
    load()
  } finally {
    busyId.value = null
  }
}

// ── Голосування (режим `votes`) ─────────────────────────────────────────────
// За фільм голосують кілька людей, тож нам потрібно розрізняти хто є хто —
// звідси вхід через Discord. Голос перемикається: перший голос кладе фільм у
// колесо, знятий останній — прибирає його звідти. Вагу сектора бекенд тримає
// рівною кількості голосів, тож улюблений фільм справді має більше шансів.

// Логін не вдався (повернулись із Discord із #guest_error) — показуємо це
// біля кнопки, а не мовчки.
const guestError = ref('')

function onLogin() {
  guestError.value = ''
  guestLogin(token)
}

function onLogout() {
  guestLogout()
}

async function onVote(m: PublicMovie) {
  if (!suggest.value || busyId.value) return
  if (!guest.value) {
    onLogin()
    return
  }

  const mine = votedByMe(m.id)
  busyId.value = m.id
  suggestError.value = ''
  try {
    const url = `/public/suggestions/${encodeURIComponent(token)}/votes`
    const { data } = mine
      ? await http.delete<PublicSuggest | null>(`${url}/${encodeURIComponent(m.id)}`, {
          headers: guestAuthHeader(),
        })
      : await http.post<PublicSuggest | null>(url, { movieId: m.id }, { headers: guestAuthHeader() })
    if (data) suggest.value = data
  } catch (e) {
    suggestError.value = apiError(e)
    // Сесію могли закрити, а токен гостя — протухнути; свіжий стан покаже, що є.
    loadGuest()
    load()
  } finally {
    busyId.value = null
  }
}

// Поки сесія триває, пропонують кілька людей одночасно — тихо освіжаємо
// список, щоб чужі пропозиції зʼявлялись без перезавантаження сторінки.
const REFRESH_MS = 15000
let refreshTimer: number | undefined

function scheduleRefresh() {
  window.clearInterval(refreshTimer)
  if (!suggest.value) return
  refreshTimer = window.setInterval(() => {
    if (document.visibilityState === 'visible' && !busyId.value) load()
  }, REFRESH_MS)
}

async function load() {
  try {
    const { data } = await http.get<{ movies: PublicMovie[]; suggest: PublicSuggest | null }>(
      `/public/movies/${encodeURIComponent(token)}`,
    )
    movies.value = data.movies
    suggest.value = data.suggest
    error.value = ''
  } catch (e) {
    error.value = apiError(e)
  } finally {
    loading.value = false
  }
}

watch(suggest, (s, prev) => {
  // Сесія зʼявилась або зникла — перезапускаємо/зупиняємо фонове оновлення.
  if (!!s !== !!prev) scheduleRefresh()
})

// Картка відкриває модалку з повним описом — у сітці опис обрізаний трьома
// рядками, і це єдиний спосіб прочитати його цілком у режимі перегляду.
const detail = ref<PublicMovie | null>(null)

function openDetail(m: PublicMovie) {
  detail.value = m
}
function closeDetail() {
  detail.value = null
}

function onKeydown(e: KeyboardEvent) {
  if (e.key !== 'Escape') return
  if (namePrompt.value) closeNamePrompt()
  else if (detail.value) closeDetail()
}

watch([detail, namePrompt], ([m, prompt]) => {
  document.body.style.overflow = m || prompt ? 'hidden' : ''
})

onUnmounted(() => {
  window.removeEventListener('keydown', onKeydown)
  window.clearInterval(refreshTimer)
  document.body.style.overflow = ''
})

onMounted(async () => {
  window.addEventListener('keydown', onKeydown)
  // Повернення з Discord: токен приїхав у #guest=… — забираємо й чистимо адресу.
  if (captureGuestFromHash()) {
    guestError.value = 'Вхід через Discord не вдався. Спробуй ще раз.'
  }
  await Promise.all([load(), loadGuest()])
  scheduleRefresh()
})
</script>

<template>
  <div class="page">
    <!-- Власний мінімальний хедер: гість не залогінений, тож AppHeader з
         навігацією та «Вийти» тут недоречний. -->
    <header class="topbar">
      <div class="brand">Кінолесо<span>.</span></div>
      <div class="right">
        <span class="who">Спільна бібліотека</span>
        <router-link class="btn btn-ghost btn-sm" :to="{ name: 'login' }">Увійти</router-link>
      </div>
    </header>

    <main class="wrap">
      <div class="lib-head">
        <div class="eyebrow">Бібліотека</div>
        <span v-if="movies.length" class="count">
          {{ filtersActive ? `${filteredMovies.length} / ${movies.length}` : movies.length }} фільм(ів)
        </span>
      </div>

      <!-- Банер сесії пропонування. Немає сесії — сторінка виглядає як раніше. -->
      <div v-if="suggest" class="sug-banner">
        <div>
          <div class="sug-title">
            {{ voteMode ? 'Голосування відкрите' : 'Пропонування відкрите' }}
          </div>
          <p v-if="voteMode" class="sug-text">
            <template v-if="singleVote">
              У тебе один голос — обери фільм, який хочеш подивитись, і він потрапить
              у колесо <strong class="sug-wheel">«{{ suggest.wheelName }}»</strong>.
              Передумав — натисни на іншому фільмі, голос переїде туди.
            </template>
            <template v-else>
              Голосуй за фільми, які хочеш подивитись — вони потрапляють у колесо
              <strong class="sug-wheel">«{{ suggest.wheelName }}»</strong>
            </template>
            Зібрано {{ totalVotes }} голосів за {{ suggest.suggested.length }} фільми.
          </p>
          <p v-else class="sug-text">
            Обирай фільми зі списку — вони одразу потрапляють у колесо
            <strong class="sug-wheel">«{{ suggest.wheelName }}»</strong>.
            Уже запропоновано: {{ suggest.suggested.length }}.
          </p>
          <p v-if="guestError" class="err">{{ guestError }}</p>
        </div>

        <!-- Хто голосує. У режимі голосування особистість береться з Discord —
             реєструватися в застосунку гостю не треба. -->
        <div v-if="voteMode" class="guest-box">
          <template v-if="guest">
            <img v-if="guest.avatarUrl" class="guest-ava" :src="guest.avatarUrl" alt="" />
            <span class="sug-who">{{ guest.name }}</span>
            <button type="button" class="link-btn" @click="onLogout">Вийти</button>
          </template>
          <button
            v-else-if="suggest.discordEnabled"
            type="button"
            class="btn btn-primary btn-sm discord-btn"
            @click="onLogin"
          >
            <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
              <path fill="currentColor" d="M20.317 4.369a19.79 19.79 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.6 12.6 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994a.076.076 0 0 0-.041-.106 13.1 13.1 0 0 1-1.872-.892.077.077 0 0 1-.008-.128c.126-.094.252-.192.372-.291a.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.009c.12.099.246.198.373.292a.077.077 0 0 1-.006.127 12.3 12.3 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.03zM8.02 15.331c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z"/>
            </svg>
            Увійти через Discord
          </button>
          <span v-else class="sug-who">Discord-логін не налаштований</span>
        </div>
        <span v-else-if="guestName" class="sug-who">Ти: {{ guestName }}</span>
      </div>

      <p v-if="error" class="err">{{ error }}</p>
      <p v-if="suggestError" class="err">{{ suggestError }}</p>

      <div v-if="movies.length" class="filter-bar">
        <input
          class="field search"
          v-model="searchQuery"
          type="search"
          placeholder="Пошук за назвою…"
        />
        <div class="filter-segs">
          <div class="seg-group">
            <span v-if="suggest" class="seg-label">Перегляд</span>
            <div class="filter-watched">
            <button type="button" class="seg" :class="{ on: watchedFilter === 'all' }" @click="watchedFilter = 'all'">Всі</button>
            <button type="button" class="seg" :class="{ on: watchedFilter === 'watched' }" @click="watchedFilter = 'watched'">Переглянуто</button>
            <button type="button" class="seg" :class="{ on: watchedFilter === 'unwatched' }" @click="watchedFilter = 'unwatched'">Не переглянуто</button>
            </div>
          </div>
          <!-- Фільтр пропозицій живе лише під час сесії. -->
          <div v-if="suggest" class="seg-group">
            <span class="seg-label">{{ voteMode ? 'Голоси' : 'Пропозиції' }}</span>
            <div class="filter-watched">
              <button type="button" class="seg" :class="{ on: suggestFilter === 'all' }" @click="suggestFilter = 'all'">Усі</button>
              <button type="button" class="seg" :class="{ on: suggestFilter === 'suggested' }" @click="suggestFilter = 'suggested'">
                {{ voteMode ? 'З голосами' : 'Запропоновані' }}
              </button>
              <button type="button" class="seg" :class="{ on: suggestFilter === 'free' }" @click="suggestFilter = 'free'">
                {{ voteMode ? 'Без голосів' : 'Ще ні' }}
              </button>
            </div>
          </div>
        </div>
        <div v-if="allGenres.length" class="filter-genres">
          <button
            v-for="g in allGenres"
            :key="g"
            type="button"
            class="chip"
            :class="{ on: filterGenres.includes(g) }"
            @click="toggleFilterGenre(g)"
          >{{ g }}</button>
          <button v-if="filtersActive" type="button" class="link-btn clear" @click="clearFilters">
            Скинути
          </button>
        </div>
      </div>

      <div v-if="loading" class="muted">Завантаження…</div>
      <div v-else-if="error" class="muted">Спробуй попросити нове посилання у власника списку.</div>
      <div v-else-if="!movies.length" class="muted">Ця бібліотека порожня.</div>
      <div v-else-if="!filteredMovies.length" class="muted">Нічого не знайдено за фільтром.</div>

      <div v-else class="grid">
        <article
          v-for="m in filteredMovies"
          :key="m.id"
          class="card"
          :class="[neonClass(m.id), { seen: m.watched }]"
          role="button"
          tabindex="0"
          :aria-label="`Показати опис: ${m.title}`"
          @click="openDetail(m)"
          @keydown.enter.prevent="openDetail(m)"
          @keydown.space.prevent="openDetail(m)"
        >
          <div class="card-poster">
            <img v-if="m.posterUrl" :src="m.posterUrl" alt="" />
            <span v-else class="poster-ph">постер</span>
            <span v-if="m.imdbRating != null" class="imdb">★ {{ m.imdbRating.toFixed(1) }}</span>
            <span v-if="m.watched" class="seen-badge" title="Переглянуто">
              <svg viewBox="0 0 24 24" width="14" height="14"><path fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" d="M20 6 9 17l-5-5"/></svg>
            </span>
            <span v-if="entries.has(m.id)" class="sug-flag">
              {{ voteMode ? `♥ ${votesOf(m.id)}` : 'Запропоновано' }}
            </span>
          </div>
          <div class="card-body">
            <h3>{{ m.title }} <span v-if="m.year" class="year">{{ m.year }}</span></h3>
            <p v-if="m.description" class="desc">{{ m.description }}</p>
            <div v-if="m.genres.length" class="genres">
              <span v-for="g in m.genres" :key="g" class="chip-sm">{{ g }}</span>
            </div>
            <div class="seen-line" :class="{ on: m.watched }">
              <template v-if="m.watched">Переглянуто{{ m.watchedAt ? ` · ${fmtDate(m.watchedAt)}` : '' }}</template>
              <template v-else>Не переглянуто</template>
            </div>

            <!-- Єдина дія гостя. click.stop — щоб не відкривалась модалка опису. -->
            <div v-if="suggest" class="card-actions" @click.stop>
              <!-- Режим голосування: голос перемикається, поруч видно, хто вже за -->
              <template v-if="voteMode">
                <div v-if="votesOf(m.id)" class="voters">
                  <span v-for="v in votersOf(m.id)" :key="v.id" class="voter" :title="v.name">
                    <img v-if="v.avatarUrl" :src="v.avatarUrl" :alt="v.name" />
                    <span v-else class="voter-ph">{{ v.name.slice(0, 1) }}</span>
                  </span>
                  <span class="voter-names">{{ votersOf(m.id).map((v) => v.name).join(', ') }}</span>
                </div>
                <button
                  type="button"
                  class="btn btn-sm sug-btn"
                  :class="votedByMe(m.id) ? 'btn-ghost voted' : 'btn-primary'"
                  :title="votedByMe(m.id) ? 'Натисни, щоб зняти свій голос' : undefined"
                  :disabled="busyId === m.id || !suggest.discordEnabled"
                  @click="onVote(m)"
                >
                  <template v-if="busyId === m.id">…</template>
                  <!-- Свій голос — це перемикач: під курсором підпис прямо каже,
                       що клік його зніме, а хрестик натякає на це й на тачскріні. -->
                  <template v-else-if="votedByMe(m.id)">
                    <span class="voted-idle">✓ Мій голос</span>
                    <span class="voted-hover">✕ Зняти голос</span>
                  </template>
                  <template v-else>{{ voteLabel(m.id) }}</template>
                </button>
              </template>

              <template v-else>
                <button
                  v-if="!entries.has(m.id)"
                  type="button"
                  class="btn btn-primary btn-sm sug-btn"
                  :disabled="busyId === m.id"
                  @click="onSuggest(m)"
                >{{ busyId === m.id ? '…' : '+ Запропонувати' }}</button>
                <span v-else class="sug-done">
                  ✓ Запропоновано{{ entries.get(m.id)?.guestName ? ` · ${entries.get(m.id)!.guestName}` : '' }}
                </span>
              </template>
            </div>
          </div>
        </article>
      </div>
    </main>

    <!-- Повний опис фільму. Тільки читання: жодних дій, лише «Закрити». -->
    <Teleport to="body">
      <div v-if="detail" class="overlay" @click.self="closeDetail">
        <div class="modal modal-lg">
          <div class="modal-head">
            <div class="eyebrow">Про фільм</div>
            <button class="close" title="Закрити" @click="closeDetail">✕</button>
          </div>

          <div class="modal-body">
            <div class="detail-grid">
              <div class="detail-poster">
                <img v-if="detail.posterUrl" :src="detail.posterUrl" alt="" />
                <span v-else class="poster-ph">постер</span>
              </div>

              <div class="detail-info">
                <h2 class="detail-title">{{ detail.title }}</h2>
                <div class="detail-meta">
                  <span v-if="detail.year">{{ detail.year }}</span>
                  <span v-if="detail.imdbRating != null" class="detail-imdb">
                    ★ {{ detail.imdbRating.toFixed(1) }} IMDb
                  </span>
                  <span class="detail-seen" :class="{ on: detail.watched }">
                    <template v-if="detail.watched">
                      Переглянуто{{ detail.watchedAt ? ` · ${fmtDate(detail.watchedAt)}` : '' }}
                    </template>
                    <template v-else>Не переглянуто</template>
                  </span>
                </div>

                <div v-if="detail.genres.length" class="genres">
                  <span v-for="g in detail.genres" :key="g" class="chip-sm">{{ g }}</span>
                </div>

                <p v-if="detail.description" class="detail-desc">{{ detail.description }}</p>
                <p v-else class="muted">Опису немає.</p>
              </div>
            </div>
          </div>

          <div class="modal-foot">
            <template v-if="suggest">
              <template v-if="voteMode">
                <span v-if="votesOf(detail.id)" class="sug-done foot">
                  ♥ {{ votesOf(detail.id) }} · {{ votersOf(detail.id).map((v) => v.name).join(', ') }}
                </span>
                <button
                  class="btn"
                  :class="votedByMe(detail.id) ? 'btn-ghost voted' : 'btn-primary'"
                  :title="votedByMe(detail.id) ? 'Натисни, щоб зняти свій голос' : undefined"
                  :disabled="busyId === detail.id || !suggest.discordEnabled"
                  @click="onVote(detail)"
                >
                  <template v-if="busyId === detail.id">…</template>
                  <template v-else-if="votedByMe(detail.id)">
                    <span class="voted-idle">✓ Мій голос</span>
                    <span class="voted-hover">✕ Зняти голос</span>
                  </template>
                  <template v-else>{{ voteLabel(detail.id) }}</template>
                </button>
              </template>

              <template v-else>
                <button
                  v-if="!entries.has(detail.id)"
                  class="btn btn-primary"
                  :disabled="busyId === detail.id"
                  @click="onSuggest(detail)"
                >{{ busyId === detail.id ? '…' : '+ Запропонувати' }}</button>
                <span v-else class="sug-done foot">
                  ✓ Запропоновано{{ entries.get(detail.id)?.guestName ? ` · ${entries.get(detail.id)!.guestName}` : '' }}
                </span>
              </template>
            </template>
            <button class="btn btn-ghost" @click="closeDetail">Закрити</button>
          </div>
        </div>
      </div>
    </Teleport>

    <!-- Ім'я гостя: питаємо один раз за сесію опції askName, далі памʼятаємо. -->
    <Teleport to="body">
      <div v-if="namePrompt" class="overlay" @click.self="closeNamePrompt">
        <div class="modal modal-sm">
          <div class="wm-eyebrow">Як тебе підписати?</div>
          <p class="sug-text">
            Ім’я побачать усі, хто відкриє це посилання. Питаємо один раз.
          </p>
          <input
            ref="nameInput"
            class="field"
            v-model="nameDraft"
            :placeholder="nameRequired ? 'Ім’я (обов’язково)' : 'Ім’я'"
            maxlength="40"
            @keydown.enter.prevent="confirmName"
          />
          <div class="wm-actions">
            <button
              class="btn btn-primary"
              :disabled="nameRequired && !nameDraft.trim()"
              @click="confirmName"
            >Запропонувати «{{ namePrompt.title }}»</button>
            <button
              v-if="!nameRequired"
              class="btn btn-ghost"
              @click="nameDraft = ''; confirmName()"
            >Без імені</button>
            <button class="btn btn-ghost" @click="closeNamePrompt">Скасувати</button>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.page { min-height: 100vh; }
.wrap { max-width: 1500px; margin: 0 auto; padding: 32px; display: flex; flex-direction: column; gap: 24px; }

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
.right { margin-left: auto; display: flex; align-items: center; gap: 14px; }
.who { font-size: 12px; color: var(--ink-faint); letter-spacing: 0.04em; }
.right .btn { text-decoration: none; display: inline-flex; align-items: center; }

.lib-head { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; }
.lib-head .eyebrow { font-size: 14px; letter-spacing: 0.26em; color: var(--ink); }
.count { font-size: 12px; letter-spacing: 0.12em; color: var(--ink-faint); }
.muted { color: var(--ink-faint); font-size: 15px; }

/* Панель фільтрів */
.filter-bar { display: flex; flex-direction: column; gap: 14px; }
.filter-bar .search { max-width: 520px; }
.filter-genres { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.filter-genres .clear { margin-left: 4px; }
.filter-watched {
  display: inline-flex; width: fit-content;
  border: 1.5px solid var(--line-soft); border-radius: 999px; overflow: hidden;
  background: rgba(10, 5, 24, 0.5);
}
.seg {
  padding: 8px 16px; background: transparent; border: none;
  color: var(--ink-muted); font-size: 12px; font-weight: 700; letter-spacing: 0.06em;
  cursor: pointer; transition: background 0.18s, color 0.18s, box-shadow 0.18s;
}
.seg:hover:not(.on) { color: var(--accent-2); }
.seg.on {
  background: linear-gradient(100deg, var(--accent) 0%, #c026d3 100%);
  color: #fff; box-shadow: 0 0 18px rgba(255, 45, 149, 0.45);
}

.chip {
  font-size: 13px; font-weight: 500; color: var(--ink-dim);
  background: rgba(10, 5, 24, 0.5); border: 1.5px solid var(--line-soft);
  padding: 7px 16px; border-radius: 999px; cursor: pointer;
  transition: border-color 0.18s, color 0.18s, background 0.18s, box-shadow 0.18s;
}
.chip:hover {
  border-color: var(--accent-2); color: var(--accent-2);
  box-shadow: 0 0 14px rgba(34, 224, 255, 0.3);
}
.chip.on {
  background: linear-gradient(100deg, var(--accent) 0%, #c026d3 100%);
  border-color: var(--accent); color: #fff; font-weight: 700;
  box-shadow: 0 0 18px rgba(255, 45, 149, 0.5);
}
.link-btn {
  background: none; border: none; padding: 0; cursor: pointer;
  font-size: 12px; color: var(--ink-muted); text-decoration: underline;
}
.link-btn:hover { color: var(--accent-2); }

/* Сітка карток — та сама, що в «Моїх фільмах», але без ряду дій */
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(215px, 1fr)); gap: 22px; }
.card {
  --neon: var(--accent-3);
  position: relative;
  border: 1.5px solid var(--neon);
  border-radius: 14px;
  background: linear-gradient(180deg, rgba(24, 17, 48, 0.9) 0%, rgba(13, 8, 28, 0.94) 100%);
  display: flex; flex-direction: column; overflow: hidden;
  box-shadow: 0 0 14px -2px var(--neon), 0 0 34px -12px var(--neon), 0 10px 30px rgba(0, 0, 0, 0.5);
  transition: transform 0.18s, box-shadow 0.18s;
}
.card { cursor: pointer; }
.card:hover {
  transform: translateY(-4px);
  box-shadow: 0 0 20px -1px var(--neon), 0 0 52px -8px var(--neon), 0 16px 40px rgba(0, 0, 0, 0.55);
}
.card:focus-visible {
  outline: none;
  transform: translateY(-4px);
  box-shadow: 0 0 0 2px var(--accent-2), 0 0 24px -2px var(--neon), 0 16px 40px rgba(0, 0, 0, 0.55);
}
.card.seen { opacity: 0.92; }

.card.n0 { --neon: var(--neon-0); }
.card.n1 { --neon: var(--neon-1); }
.card.n2 { --neon: var(--neon-2); }
.card.n3 { --neon: var(--neon-3); }
.card.n4 { --neon: var(--neon-4); }
.card.n5 { --neon: var(--neon-5); }

.card-poster {
  position: relative; aspect-ratio: 2/3;
  display: flex; align-items: center; justify-content: center;
  margin: 8px 8px 0; border-radius: 10px; overflow: hidden;
  background:
    repeating-linear-gradient(135deg, rgba(255, 255, 255, 0.035) 0 10px, transparent 10px 20px),
    #171130;
}
.card-poster img { width: 100%; height: 100%; object-fit: cover; }
.card.seen .card-poster img { filter: grayscale(0.4) brightness(0.85); }
.poster-ph {
  color: var(--ink-faint); font-size: 12px; letter-spacing: 0.18em; text-transform: lowercase;
}

.imdb {
  position: absolute; bottom: 8px; right: 8px;
  background: rgba(10, 5, 24, 0.82); border: 1px solid var(--neon); color: var(--neon);
  font-size: 12px; font-weight: 800; padding: 3px 8px; border-radius: 999px;
  backdrop-filter: blur(4px);
}
.seen-badge {
  position: absolute; top: 8px; left: 8px; width: 24px; height: 24px; border-radius: 50%;
  background: var(--accent-4); color: #04180e;
  display: flex; align-items: center; justify-content: center;
  box-shadow: 0 0 14px rgba(57, 255, 168, 0.6);
}

.card-body { padding: 14px; display: flex; flex-direction: column; gap: 8px; flex: 1; }
.card-body h3 {
  font-size: 16px; line-height: 1.25; font-weight: 600;
  color: var(--neon); text-shadow: 0 0 14px color-mix(in srgb, var(--neon) 45%, transparent);
}
.year { display: block; margin-top: 3px; color: var(--ink-faint); font-weight: 500; font-size: 13px; }
.desc {
  font-size: 13px; color: var(--ink-dim); line-height: 1.45;
  display: -webkit-box; -webkit-line-clamp: 3; line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden;
}
.genres { display: flex; flex-wrap: wrap; gap: 5px; }
.chip-sm {
  font-size: 11px; font-weight: 600; color: var(--ink-muted);
  background: rgba(255, 255, 255, 0.03); border: 1px solid var(--line-soft);
  padding: 2px 9px; border-radius: 999px; white-space: nowrap;
}
.seen-line { font-size: 11px; font-weight: 700; letter-spacing: 0.1em; text-transform: uppercase; color: var(--ink-faint); margin-top: auto; }
.seen-line.on { color: var(--accent-4); text-shadow: 0 0 12px rgba(57, 255, 168, 0.4); }

.err { color: var(--danger); font-size: 14px; }

/* ── Пропонування ── */
.sug-banner {
  display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap;
  padding: 16px 20px; border-radius: 14px;
  border: 1.5px solid var(--accent);
  background: linear-gradient(100deg, rgba(255, 45, 149, 0.14) 0%, rgba(192, 38, 211, 0.1) 100%);
  box-shadow: 0 0 24px -8px var(--accent);
}
.sug-title {
  font-size: 12px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.18em;
  color: var(--accent); margin-bottom: 6px;
}
.sug-text { font-size: 14px; color: var(--ink-dim); line-height: 1.5; }
.sug-wheel { color: var(--accent-2); font-weight: 700; }
.sug-who {
  font-size: 12px; letter-spacing: 0.08em; color: var(--ink-faint);
  border: 1px solid var(--line-soft); border-radius: 999px; padding: 6px 14px; white-space: nowrap;
}

.filter-segs { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 12px 20px; }
.seg-group { display: flex; flex-direction: column; gap: 6px; }
.seg-label {
  font-size: 10px; font-weight: 700; letter-spacing: 0.16em; text-transform: uppercase;
  color: var(--ink-faint);
}

/* Позначка на постері: видно, що фільм уже в колесі */
.sug-flag {
  position: absolute; top: 8px; right: 8px;
  background: rgba(10, 5, 24, 0.85); border: 1px solid var(--accent); color: var(--accent);
  font-size: 10px; font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase;
  padding: 3px 8px; border-radius: 999px; backdrop-filter: blur(4px);
}

/* ── Голосування через Discord ── */
.guest-box { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.guest-ava { width: 28px; height: 28px; border-radius: 50%; border: 1px solid var(--line-soft); }
.discord-btn { display: inline-flex; align-items: center; gap: 8px; white-space: nowrap; }

/* Аватарки тих, хто вже проголосував: колом, з наїздом одна на одну */
.voters { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.voter {
  width: 22px; height: 22px; border-radius: 50%; overflow: hidden; flex: none;
  border: 1px solid var(--line-soft); background: rgba(255, 255, 255, 0.05);
  display: inline-flex; align-items: center; justify-content: center;
}
.voter img { width: 100%; height: 100%; object-fit: cover; }
.voter-ph { font-size: 11px; font-weight: 800; color: var(--ink-muted); text-transform: uppercase; }
.voter-names {
  flex: 1 1 100%; min-width: 0;
  font-size: 11px; color: var(--ink-faint); line-height: 1.3;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}

.card-actions { margin-top: 4px; display: flex; flex-direction: column; gap: 8px; }
.sug-btn { width: 100%; justify-content: center; }

/* Кнопка «Мій голос» має читатись як перемикач, а не як статус: хрестик видно
   завжди (єдиний натяк для тачскріна), а під курсором підпис каже прямо. */
.voted .voted-hover { display: none; }
.voted .voted-idle::after { content: ' ✕'; opacity: 0.6; }
@media (hover: hover) {
  .voted:hover:not(:disabled) .voted-idle { display: none; }
  .voted:hover:not(:disabled) .voted-hover { display: inline; }
  .voted:hover:not(:disabled) {
    border-color: var(--danger);
    color: var(--danger);
  }
}
.sug-done {
  display: block; font-size: 11px; font-weight: 700; letter-spacing: 0.08em;
  text-transform: uppercase; color: var(--accent);
  text-shadow: 0 0 12px rgba(255, 45, 149, 0.4);
}
.sug-done.foot { align-self: center; text-transform: none; letter-spacing: 0.04em; font-size: 13px; }

/* Модалка з іменем гостя */
.modal-sm { width: min(400px, 92vw); padding: 26px; gap: 14px; }
.wm-eyebrow { font-size: 11px; text-transform: uppercase; letter-spacing: 0.18em; color: var(--accent-2); }
.wm-actions { display: flex; flex-direction: column; gap: 10px; margin-top: 4px; }
.wm-actions .btn { width: 100%; justify-content: center; text-align: center; white-space: normal; }

/* Модалка з повним описом */
.overlay {
  position: fixed; inset: 0; z-index: 100;
  background: rgba(4, 2, 12, 0.75);
  backdrop-filter: blur(6px);
  display: flex; align-items: center; justify-content: center; padding: 20px;
}
.modal {
  background: linear-gradient(180deg, #1a1338 0%, #100a26 100%);
  border: 1.5px solid var(--line); border-radius: 16px;
  box-shadow: 0 0 40px -10px var(--accent-3), 0 30px 70px rgba(0, 0, 0, 0.7);
  display: flex; flex-direction: column; max-height: 90vh;
}
.modal-lg { width: min(760px, 94vw); }
.modal-head {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  padding: 18px 24px; border-bottom: 1px solid var(--line-soft);
}
.modal-head .eyebrow {
  font-size: 11px; text-transform: uppercase; letter-spacing: 0.18em; color: var(--accent-2);
}
.modal-body { padding: 24px; overflow-y: auto; }
.modal-foot {
  display: flex; gap: 12px; padding: 16px 24px;
  border-top: 1px solid var(--line-soft);
}
.close {
  width: 32px; height: 32px; flex: 0 0 32px; border-radius: 8px;
  display: flex; align-items: center; justify-content: center;
  background: transparent; border: none; color: var(--ink-muted);
  font-size: 16px; cursor: pointer; transition: color 0.18s, background 0.18s;
}
.close:hover { color: var(--accent); background: rgba(255, 45, 149, 0.1); }

.detail-grid { display: grid; grid-template-columns: 220px 1fr; gap: 24px; align-items: start; }
.detail-poster {
  width: 100%; aspect-ratio: 2/3; border-radius: 10px; overflow: hidden;
  display: flex; align-items: center; justify-content: center;
  border: 1.5px solid var(--line-soft);
  background:
    repeating-linear-gradient(135deg, rgba(255, 255, 255, 0.035) 0 10px, transparent 10px 20px),
    #171130;
}
.detail-poster img { width: 100%; height: 100%; object-fit: cover; }
.detail-info { display: flex; flex-direction: column; gap: 14px; }
.detail-title {
  font-size: 26px; font-weight: 700; line-height: 1.2; color: var(--accent-2);
  text-shadow: 0 0 16px rgba(34, 224, 255, 0.4);
}
.detail-meta {
  display: flex; flex-wrap: wrap; align-items: center; gap: 14px;
  font-size: 13px; color: var(--ink-faint);
}
.detail-imdb { color: var(--accent-3); font-weight: 700; }
.detail-seen { font-size: 11px; font-weight: 700; letter-spacing: 0.1em; text-transform: uppercase; }
.detail-seen.on { color: var(--accent-4); text-shadow: 0 0 12px rgba(57, 255, 168, 0.4); }
/* Головне тут — опис БЕЗ обрізання, на відміну від картки в сітці. */
.detail-desc {
  font-size: 15px; line-height: 1.65; color: var(--ink-dim); white-space: pre-line;
}

@media (max-width: 640px) {
  .detail-grid { grid-template-columns: 1fr; }
  .detail-poster { max-width: 200px; }
}

@media (max-width: 720px) {
  .topbar { gap: 18px; padding: 14px 18px; flex-wrap: wrap; }
  .wrap { padding: 20px 16px; }
  .who { display: none; }
}
</style>
