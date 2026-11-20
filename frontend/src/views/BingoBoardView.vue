<script setup lang="ts">
// /bingo/:token — дошка бінго за посиланням, без логіну (макет: screens/02–08).
//
// Спільне (на сервері): назва, розмір, вільний центр, набір варіантів —
// редагує кожен, хто має посилання; підтягуємо опитуванням, поки вкладка видима.
// Табличка залежить від режиму дошки:
//   • personal — у кожного своя, у localStorage (див. lib/bingo-card.ts);
//   • shared — одна на всіх, на сервері; формує, закреслює й скидає кожен.
// В обох режимах табличка — знімок текстів, тож зміни дошки її не ламають;
// якщо налаштування розійшлися з табличкою, показуємо підказку «застаріла».
// Закритий банер «БІНГО!» і схована підказка — завжди особисті.
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import BingoHeader from '../components/BingoHeader.vue'
import BingoGrid from '../components/BingoGrid.vue'
import BingoVariants, { type AddResult } from '../components/BingoVariants.vue'
import {
  addItem,
  bingoError,
  duplicateText,
  fetchBoard,
  formSharedCard,
  isCardChanged,
  isNotFound,
  removeItem,
  resetSharedMarks,
  setSharedMark,
  updateBoard,
  type BingoBoard,
  type BingoMode,
  type BingoSize,
  type SharedBingoCard,
} from '../api/bingo'
import {
  formCard,
  freeIndex,
  loadCard,
  loadSharedPrefs,
  plural,
  saveCard,
  saveSharedPrefs,
  settingsKey,
  sizeLabel,
  type BingoCard,
  type SharedPrefs,
} from '../lib/bingo-card'
import { rememberBoard } from '../lib/bingo-history'
import { findCompletedLines, lineKey, lineLabel } from '../lib/bingo-lines'
import { askConfirm } from '../lib/confirm'

// Спільну табличку закреслюють кілька людей, тож її опитуємо частіше.
const POLL_MS = 2000
const POLL_PERSONAL_EVERY = 2 // у режимі personal — кожен другий тік (4 с)

const route = useRoute()
const token = String(route.params.token)

const board = ref<BingoBoard | null>(null)
const loading = ref(true)
const notFound = ref(false)
const loadError = ref('')

// ── Завантаження й опитування ──────────────────────────────────────────────
// Відповідь опитування, що стартувало до нашої ж зміни, могла б на мить
// «відкотити» щойно доданий варіант. Тому кожна зміна збільшує лічильник, а
// застарілі відповіді відкидаємо.
let mutationSeq = 0
let inflight = false

async function refresh() {
  if (inflight) return
  inflight = true
  const seq = mutationSeq
  try {
    const data = await fetchBoard(token)
    if (seq === mutationSeq) board.value = data
    loadError.value = ''
  } catch (e) {
    if (isNotFound(e)) {
      notFound.value = true
      board.value = null
    } else if (!board.value) {
      loadError.value = bingoError(e)
    }
  } finally {
    inflight = false
    loading.value = false
  }
}

let timer: ReturnType<typeof setInterval> | undefined
function onVisibility() {
  if (document.visibilityState === 'visible' && !notFound.value) refresh()
}

let tick = 0
onMounted(() => {
  refresh()
  timer = setInterval(() => {
    tick++
    if (!isShared.value && tick % POLL_PERSONAL_EVERY !== 0) return
    if (document.visibilityState === 'visible' && !notFound.value) refresh()
  }, POLL_MS)
  document.addEventListener('visibilitychange', onVisibility)
})
onBeforeUnmount(() => {
  clearInterval(timer)
  document.removeEventListener('visibilitychange', onVisibility)
})

// Назву, розмір і режим у «Моїх бінго» тримаємо свіжими — і після своїх
// змін, і після чужих. Пишемо лише коли щось із них змінилося.
watch(
  () => (board.value ? `${board.value.title}|${board.value.mode}|${board.value.size}` : ''),
  (key) => {
    if (key && board.value) rememberBoard(board.value)
  },
)

watch(
  () => board.value?.title,
  (t) => {
    document.title = t ? `${t} · Бінго · Кінолесо` : 'Бінго · Кінолесо'
  },
)

// ── Дії над спільним набором (передаються в BingoVariants) ─────────────────
async function onAdd(text: string): Promise<AddResult> {
  try {
    const item = await addItem(token, text)
    mutationSeq++
    if (board.value && !board.value.items.some((i) => i.id === item.id)) {
      board.value = { ...board.value, items: [...board.value.items, item] }
    }
    return { ok: true }
  } catch (e) {
    const dup = duplicateText(e)
    if (dup !== null) return { duplicate: dup }
    return { error: bingoError(e) }
  }
}

async function onRemove(id: string): Promise<string | null> {
  try {
    await removeItem(token, id)
  } catch (e) {
    // Уже видалив хтось інший — результат той самий, помилку не показуємо.
    if (!isNotFound(e)) return bingoError(e)
  }
  mutationSeq++
  if (board.value) board.value = { ...board.value, items: board.value.items.filter((i) => i.id !== id) }
  return null
}

async function onUpdate(body: { size: BingoSize; freeCenter: boolean; mode: BingoMode }): Promise<string | null> {
  // Режим змінює гру для всіх учасників — питаємо.
  if (board.value && body.mode !== board.value.mode) {
    const toShared = body.mode === 'shared'
    const ok = await askConfirm({
      title: toShared ? 'Одна табличка на всіх?' : 'Кожному свою табличку?',
      text: toShared
        ? 'Усі гратимуть на одній табличці й закреслюватимуть її разом. Особисті таблички учасників сховаються — повернуться, якщо перемкнути назад.'
        : 'Кожен формуватиме й закреслюватиме свою табличку. Спільна табличка сховається — повернеться, якщо перемкнути назад.',
      confirmText: toShared ? 'Так, одна на всіх' : 'Так, кожному свою',
    })
    if (!ok) return null
  }
  try {
    const data = await updateBoard(token, body)
    mutationSeq++
    board.value = data
    return null
  } catch (e) {
    return bingoError(e)
  }
}

// ── Табличка ───────────────────────────────────────────────────────────────
const isShared = computed(() => board.value?.mode === 'shared')

// Особиста (режим personal).
const localCard = ref<BingoCard | null>(loadCard(token))
function setLocal(next: BingoCard) {
  localCard.value = next
  saveCard(token, next)
}

// Особисте поверх спільної таблички (режим shared).
const sharedPrefs = ref<SharedPrefs | null>(null)
watch(
  () => board.value?.sharedCard?.id,
  (id) => {
    sharedPrefs.value = id ? loadSharedPrefs(token, id) : null
  },
  { immediate: true },
)

// Те, з чим працює решта сторінки, — однакове для обох режимів.
const card = computed<BingoCard | null>(() => {
  if (!isShared.value) return localCard.value
  const sc = board.value?.sharedCard
  if (!sc) return null
  const p = sharedPrefs.value
  return {
    v: 1,
    size: sc.size,
    freeCenter: sc.freeCenter,
    cells: sc.cells,
    marked: sc.marked,
    seenLines: p?.seenLines ?? [],
    staleHiddenFor: p?.staleHiddenFor ?? null,
  }
})

/** Особисті позначки: закриті банери й схована підказка — в обох режимах. */
function setOwnBits(bits: { seenLines?: string[]; staleHiddenFor?: string | null }) {
  if (isShared.value) {
    const sc = board.value?.sharedCard
    if (!sc) return
    const prev = sharedPrefs.value ?? { cardId: sc.id, seenLines: [], staleHiddenFor: null }
    const next = { ...prev, ...bits, cardId: sc.id }
    sharedPrefs.value = next
    saveSharedPrefs(token, next)
  } else if (localCard.value) {
    setLocal({ ...localCard.value, ...bits })
  }
}

// Дії над спільною табличкою йдуть строго по черзі: два швидкі кліки по одній
// клітинці («закреслити», «зняти») не можуть дійти до сервера навпаки.
// Зміну показуємо одразу, а відповідь сервера її підтверджує.
const sharedError = ref('')
let sharedQueue: Promise<unknown> = Promise.resolve()
let sharedSeq = 0

function sharedAction(
  optimistic: ((sc: SharedBingoCard) => SharedBingoCard) | null,
  call: () => Promise<BingoBoard>,
): Promise<void> {
  const b = board.value
  if (optimistic && b?.sharedCard) board.value = { ...b, sharedCard: optimistic(b.sharedCard) }
  mutationSeq++
  const mine = ++sharedSeq
  sharedError.value = ''
  const run = sharedQueue.then(async () => {
    try {
      const data = await call()
      // Поки запит ішов, могли натиснути ще щось — тоді чекаємо на останню
      // відповідь, щоб не «відкотити» вже показане.
      if (mine === sharedSeq) board.value = data
    } catch (e) {
      sharedError.value = isCardChanged(e)
        ? 'Табличку щойно сформували заново — показуємо нову.'
        : bingoError(e)
      mutationSeq++
      await refresh()
    }
  })
  sharedQueue = run.catch(() => undefined)
  return run
}

const count = computed(() => board.value?.items.length ?? 0)
const need = computed(() => board.value?.requiredCount ?? 0)
const canForm = computed(() => !!board.value && count.value >= need.value && need.value > 0)
const boardSz = computed(() => (board.value ? sizeLabel(board.value.size) : ''))

const cardFree = computed(() => (card.value ? freeIndex(card.value.size, card.value.freeCenter) : null))
const markedCount = computed(() => card.value?.marked.length ?? 0)
const totalCells = computed(() => card.value?.cells.filter((c) => c !== null).length ?? 0)
const lines = computed(() =>
  card.value ? findCompletedLines(card.value.size, card.value.marked, cardFree.value) : [],
)
const bannerLine = computed(() => {
  const seen = new Set(card.value?.seenLines ?? [])
  return lines.value.find((l) => !seen.has(lineKey(l))) ?? null
})

function toggle(i: number) {
  const c = card.value
  if (!c) return
  const on = !c.marked.includes(i)
  if (isShared.value) {
    const cardId = board.value?.sharedCard?.id
    if (!cardId) return
    sharedAction(
      (sc) => ({ ...sc, marked: on ? [...sc.marked.filter((x) => x !== i), i] : sc.marked.filter((x) => x !== i) }),
      () => setSharedMark(token, { cardId, index: i, marked: on }),
    )
    return
  }
  const marked = on ? [...c.marked, i] : c.marked.filter((x) => x !== i)
  // Лінію, яку розібрали, забуваємо — заповнять знову, банер покажеться знову.
  const done = new Set(findCompletedLines(c.size, marked, cardFree.value).map(lineKey))
  setLocal({ ...c, marked, seenLines: c.seenLines.filter((k) => done.has(k)) })
}

// У спільній табличці закреслення міняють і інші, тож розібрані лінії
// забуваємо тут, а не в toggle.
watch(
  () => lines.value.map(lineKey).join(','),
  () => {
    if (!isShared.value || !sharedPrefs.value) return
    const done = new Set(lines.value.map(lineKey))
    const kept = sharedPrefs.value.seenLines.filter((k) => done.has(k))
    if (kept.length !== sharedPrefs.value.seenLines.length) setOwnBits({ seenLines: kept })
  },
)

async function resetMarks() {
  const c = card.value
  if (!c) return
  if (!isShared.value) {
    setLocal({ ...c, marked: [], seenLines: [] })
    return
  }
  const cardId = board.value?.sharedCard?.id
  if (!cardId) return
  const n = c.marked.length
  const ok = await askConfirm({
    title: 'Скинути закреслення для всіх?',
    text: `Табличка спільна: ${n} ${plural(n, ['закреслення', 'закреслення', 'закреслень'])} зникне в усіх учасників. Розкладка лишиться.`,
    confirmText: 'Так, скинути',
    danger: true,
  })
  if (!ok) return
  await sharedAction((sc) => ({ ...sc, marked: [] }), () => resetSharedMarks(token, cardId))
}

async function form() {
  const b = board.value
  if (!b || !canForm.value) return
  const n = markedCount.value
  // Питаємо завжди, коли табличка вже є, навіть без закреслень: кнопка стоїть
  // поруч із «Скинути закреслення», і випадковий клік губить розкладку.
  if (card.value) {
    const lost =
      n > 0
        ? `Поточну розкладку і ${n} ${plural(n, ['закреслення', 'закреслення', 'закреслень'])} буде втрачено.`
        : 'Поточну розкладку буде замінено новою.'
    const ok = await askConfirm({
      title: 'Сформувати нову табличку?',
      text: isShared.value
        ? `Табличка спільна: ${lost.charAt(0).toLowerCase()}${lost.slice(1, -1)} в усіх учасників. Варіанти лишаться без змін.`
        : `${lost} Варіанти лишаться без змін, а в друзів нічого не зміниться.`,
      confirmText: 'Так, сформувати',
      danger: true,
    })
    if (!ok) return
  }
  // Дошка могла змінитися, поки було відкрите вікно.
  const fresh = board.value
  if (!fresh || fresh.items.length < fresh.requiredCount) return
  if (fresh.mode === 'shared') {
    // Розкладку перемішує сервер — табличка одна на всіх.
    await sharedAction(null, () => formSharedCard(token))
    return
  }
  setLocal(formCard(fresh.items.map((i) => i.text), fresh.size, fresh.freeCenter))
}

function keepPlaying() {
  const c = card.value
  if (!c) return
  setOwnBits({ seenLines: [...new Set([...c.seenLines, ...lines.value.map(lineKey)])] })
}

// ── Табличка застаріла ─────────────────────────────────────────────────────
const boardKey = computed(() => (board.value ? settingsKey(board.value.size, board.value.freeCenter) : ''))
const stale = computed(
  () => !!board.value && !!card.value && settingsKey(card.value.size, card.value.freeCenter) !== boardKey.value,
)
const showStale = computed(() => stale.value && card.value?.staleHiddenFor !== boardKey.value)

function describe(size: number, free: boolean, withCenter: boolean): string {
  const s = sizeLabel(size)
  if (!withCenter || size % 2 === 0) return s
  return `${s} ${free ? 'з вільним центром' : 'без вільного центру'}`
}
const staleText = computed(() => {
  const b = board.value
  const c = card.value
  if (!b || !c) return { strong: '', rest: '' }
  // Якщо розмір той самий — різниця лише у вільному центрі, кажемо про нього.
  const centerOnly = b.size === c.size
  return {
    strong: `Дошку змінили на ${describe(b.size, b.freeCenter, centerOnly)}.`,
    rest: `${isShared.value ? 'Спільна табличка' : 'Твоя табличка'} ще ${describe(c.size, c.freeCenter, centerOnly)} — можна дограти або сформувати нову.`,
  }
})

function hideStale() {
  if (card.value) setOwnBits({ staleHiddenFor: boardKey.value })
}

// ── Посилання ──────────────────────────────────────────────────────────────
const shareUrl = `${window.location.origin}/bingo/${token}`
const copied = ref(false)
let copiedTimer: ReturnType<typeof setTimeout> | undefined

async function copyLink() {
  try {
    await navigator.clipboard.writeText(shareUrl)
  } catch {
    // Без доступу до буфера (http, старий браузер) — старий спосіб.
    const ta = document.createElement('textarea')
    ta.value = shareUrl
    ta.setAttribute('readonly', '')
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    try {
      document.execCommand('copy')
    } finally {
      ta.remove()
    }
  }
  copied.value = true
  clearTimeout(copiedTimer)
  copiedTimer = setTimeout(() => (copied.value = false), 2000)
}
onBeforeUnmount(() => clearTimeout(copiedTimer))

const shortfall = computed(() => Math.max(0, need.value - count.value))
</script>

<template>
  <BingoHeader />

  <main v-if="loading && !board" class="board state">
    <p class="state-text">Завантажуємо дошку…</p>
  </main>

  <main v-else-if="notFound" class="board state">
    <div class="state-card">
      <div class="state-title">Дошку не знайдено</div>
      <p class="state-text">Можливо, в посиланні помилка. Перевір його або створи нову дошку.</p>
      <router-link :to="{ name: 'bingo' }" class="btn btn-primary state-btn">Створити дошку</router-link>
    </div>
  </main>

  <main v-else-if="!board" class="board state">
    <div class="state-card">
      <div class="state-title">Не вдалося завантажити дошку</div>
      <p class="state-text">{{ loadError }}</p>
      <button type="button" class="btn state-btn" @click="refresh">Спробувати ще раз</button>
    </div>
  </main>

  <main v-else class="board">
    <div class="top">
      <div class="heading">
        <div class="eyebrow">
          Бінго · {{ boardSz }}<template v-if="board.freeCenter"> · вільний центр</template>
          · {{ isShared ? 'одна на всіх' : 'у кожного своя' }}
        </div>
        <h1 class="h1">{{ board.title }}</h1>
      </div>
      <div class="share">
        <div class="link" :title="shareUrl">
          <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" class="ico"><path d="M10 13a5 5 0 0 0 7.07 0l3-3a5 5 0 0 0-7.07-7.07l-1.5 1.5" /><path d="M14 11a5 5 0 0 0-7.07 0l-3 3a5 5 0 0 0 7.07 7.07l1.5-1.5" /></svg>
          <span class="link-text">…/bingo/{{ token }}</span>
        </div>
        <button type="button" class="btn share-btn" :class="{ copied }" aria-live="polite" @click="copyLink">
          <svg v-if="copied" aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" class="ico"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
          <svg v-else aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" class="ico"><path d="M10 13a5 5 0 0 0 7.07 0l3-3a5 5 0 0 0-7.07-7.07l-1.5 1.5" /><path d="M14 11a5 5 0 0 0-7.07 0l-3 3a5 5 0 0 0 7.07 7.07l1.5-1.5" /></svg>
          {{ copied ? 'Скопійовано' : 'Скопіювати посилання' }}
        </button>
      </div>
    </div>

    <div class="body">
      <div class="play">
        <!-- Банер «БІНГО!» -->
        <div v-if="card && bannerLine" role="status" aria-live="assertive" class="banner">
          <span aria-hidden="true" class="spark k1" /><span aria-hidden="true" class="spark k2" />
          <span aria-hidden="true" class="spark k3" /><span aria-hidden="true" class="spark k4" />
          <div class="banner-title">БІНГО!</div>
          <div class="banner-line">
            <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
            {{ lineLabel(bannerLine) }} · лінію заповнено
          </div>
          <div class="banner-actions">
            <button type="button" class="btn" @click="keepPlaying">Грати далі</button>
            <button type="button" class="btn icon-btn" :disabled="!canForm" @click="form">
              <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 3h5v5" /><path d="M4 20L21 3" /><path d="M21 16v5h-5" /><path d="M15 15l6 6" /><path d="M4 4l5 5" /></svg>
              Нова табличка
            </button>
          </div>
        </div>

        <!-- Підказка «табличка застаріла» -->
        <div v-if="showStale" role="status" class="stale">
          <span class="stale-ico">
            <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9" /><path d="M12 11v5.5" /><path d="M12 7.5v.01" /></svg>
          </span>
          <p class="stale-text"><strong>{{ staleText.strong }}</strong> {{ staleText.rest }}</p>
          <button type="button" class="btn btn-sm icon-btn" :disabled="!canForm" @click="form">
            <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 3h5v5" /><path d="M4 20L21 3" /><path d="M21 16v5h-5" /><path d="M15 15l6 6" /><path d="M4 4l5 5" /></svg>
            Сформувати {{ boardSz }}
          </button>
          <button type="button" class="stale-close" aria-label="Сховати підказку" @click="hideStale">
            <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>

        <template v-if="card">
          <BingoGrid
            :size="card.size"
            :cells="card.cells"
            :marked="card.marked"
            :free-center="card.freeCenter"
            @toggle="toggle"
          />
          <div class="controls">
            <div class="tally">
              <span class="tally-label">Закреслено</span>
              <span class="tally-value">{{ markedCount }}<span class="tally-total"> / {{ totalCells }}</span></span>
            </div>
            <button type="button" class="btn btn-ghost icon-btn" :disabled="markedCount === 0" @click="resetMarks">
              <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7" /><path d="M3 3v6h6" /></svg>
              Скинути закреслення
            </button>
            <button type="button" class="btn icon-btn" :disabled="!canForm" @click="form">
              <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 3h5v5" /><path d="M4 20L21 3" /><path d="M21 16v5h-5" /><path d="M15 15l6 6" /><path d="M4 4l5 5" /></svg>
              Сформувати заново
            </button>
          </div>
          <p v-if="sharedError" role="alert" class="shared-error">{{ sharedError }}</p>
          <p v-if="!bannerLine" class="hint">
            <template v-if="isShared">
              Натисни на клітинку, коли це станеться. Табличка спільна — закреслення бачать і можуть змінити всі, хто має посилання.
            </template>
            <template v-else>
              Натисни на клітинку, коли це станеться. Табличка лише твоя — у друзів ті самі варіанти в іншому порядку.
            </template>
          </p>
        </template>

        <div v-else class="placeholder">
          <BingoGrid :size="board.size" :cells="null" />
          <div class="overlay">
            <div class="overlay-card">
              <template v-if="count > 0 && shortfall > 0">
                <div class="minus">−{{ shortfall }}</div>
                <div class="overlay-title">Бракує {{ shortfall }} {{ plural(shortfall, ['варіанта', 'варіантів', 'варіантів']) }}</div>
                <p class="overlay-text">
                  Для {{ boardSz }} потрібно {{ need }}, зараз {{ count }}. Кнопка оживе, щойно варіантів вистачить.
                </p>
              </template>
              <template v-else>
                <div class="overlay-title">Табличка з'явиться тут</div>
                <p v-if="count === 0" class="overlay-text">
                  Спершу додайте варіанти <span class="dir-wide">праворуч</span><span class="dir-narrow">нижче</span>.
                  Для {{ boardSz }}<template v-if="board.freeCenter"> із вільним центром</template> потрібно {{ need }}.
                </p>
                <p v-else-if="isShared" class="overlay-text">
                  Варіантів досить: у табличку потрапить {{ need }} випадкових. Табличка буде одна на всіх — закреслювати зможе кожен.
                </p>
                <p v-else class="overlay-text">
                  Варіантів досить: у табличку потрапить {{ need }} випадкових. У друзів — ті самі варіанти в іншому порядку.
                </p>
              </template>
              <button type="button" class="btn btn-primary icon-btn overlay-btn" :disabled="!canForm" @click="form">
                <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 3h5v5" /><path d="M4 20L21 3" /><path d="M21 16v5h-5" /><path d="M15 15l6 6" /><path d="M4 4l5 5" /></svg>
                Сформувати табличку
              </button>
              <p v-if="sharedError" role="alert" class="shared-error">{{ sharedError }}</p>
            </div>
          </div>
        </div>
      </div>

      <aside class="side">
        <BingoVariants
          :items="board.items"
          :size="board.size"
          :free-center="board.freeCenter"
          :mode="board.mode"
          :required-count="board.requiredCount"
          :collapsible="!!card"
          :add="onAdd"
          :remove="onRemove"
          :update="onUpdate"
        />
      </aside>
    </div>
  </main>
</template>

<style scoped>
.board {
  max-width: 1160px;
  margin: 0 auto;
  padding: 40px 0 60px;
  display: flex; flex-direction: column; gap: 32px;
}

.top { display: flex; align-items: flex-end; justify-content: space-between; gap: 32px; }
.heading { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.h1 {
  margin: 0; font-size: 30px; line-height: 1.2;
  color: var(--accent-2); text-shadow: 0 0 18px rgba(34, 224, 255, 0.4);
  overflow-wrap: anywhere;
}
.share { width: 470px; flex: 0 0 auto; display: flex; align-items: center; gap: 8px; }
.link {
  flex: 1 1 auto; min-width: 0;
  display: flex; align-items: center; gap: 8px;
  height: 44px; padding: 0 14px;
  border: 1.5px solid var(--line-soft); border-radius: 10px;
  background: rgba(10, 5, 24, 0.6);
  color: var(--ink-muted); font-size: 13px;
  white-space: nowrap; overflow: hidden;
}
.link-text { overflow: hidden; text-overflow: ellipsis; }
.ico { flex: 0 0 auto; }
.share-btn { display: inline-flex; align-items: center; justify-content: center; gap: 8px; min-height: 44px; white-space: nowrap; }
.share-btn.copied { border-color: var(--accent-2); color: var(--accent-2); box-shadow: 0 0 14px rgba(34, 224, 255, 0.35); }

.body { display: flex; gap: 56px; align-items: flex-start; }
.play { flex: 0 0 640px; width: 640px; min-width: 0; }
.side { flex: 1 1 auto; min-width: 0; }

.shared-error {
  margin: 12px 0 0; font-size: 13px; line-height: 1.45;
  color: var(--accent-5);
}

.icon-btn { display: inline-flex; align-items: center; justify-content: center; gap: 8px; min-height: 44px; white-space: nowrap; }
.icon-btn.btn-sm { min-height: 36px; }

/* Банер БІНГО! */
.banner {
  position: relative;
  display: flex; flex-direction: column; align-items: center; gap: 14px;
  padding: 22px 32px;
  margin-bottom: 22px;
  border: 2px solid var(--accent-2);
  border-radius: var(--radius);
  background: radial-gradient(80% 120% at 50% 40%, rgba(255, 45, 149, 0.18) 0%, rgba(10, 4, 24, 0.75) 70%);
  box-shadow: 0 0 18px rgba(34, 224, 255, 0.55), inset 0 0 22px rgba(34, 224, 255, 0.3);
  text-align: center;
}
.spark {
  position: absolute; width: 10px; height: 10px;
  transform: rotate(45deg);
  border: 2px solid currentColor; box-shadow: 0 0 10px currentColor;
}
.k1 { left: 8%; top: 14%; color: var(--accent-2); }
.k2 { left: 90%; top: 18%; color: var(--accent-4); }
.k3 { left: 4%; top: 78%; color: var(--accent-3); }
.k4 { left: 94%; top: 74%; color: var(--accent-5); }
.banner-title {
  font-size: 92px; line-height: 1; font-weight: 900; letter-spacing: 0.06em;
  color: #ffe3f1;
  transform: skewX(-8deg) rotate(-2deg);
  text-shadow: 0 0 4px var(--accent), 0 0 12px var(--accent), 0 0 28px var(--accent), 0 0 56px rgba(255, 45, 149, 0.75);
}
.banner-line {
  display: flex; align-items: center; gap: 8px;
  font-size: 12px; font-weight: 800; letter-spacing: 0.2em; text-transform: uppercase;
  color: var(--accent-4); text-shadow: 0 0 10px rgba(57, 255, 168, 0.6);
}
.banner-actions { display: flex; gap: 8px; flex-wrap: wrap; justify-content: center; }
.banner-actions .btn { min-height: 44px; }

/* Підказка «застаріла» */
.stale {
  display: flex; align-items: center; gap: 14px;
  padding: 10px 10px 10px 16px;
  margin-bottom: 16px;
  border: 1.5px solid var(--line);
  border-radius: var(--radius);
  background: rgba(163, 91, 255, 0.08);
}
.stale-ico { color: var(--accent-3); display: inline-flex; }
.stale-text { margin: 0; flex: 1; font-size: 13.5px; line-height: 1.45; color: var(--ink-dim); }
.stale-text strong { color: var(--ink); font-weight: 700; }
.stale-close {
  width: 36px; height: 36px; flex: 0 0 auto;
  display: inline-flex; align-items: center; justify-content: center;
  border: none; border-radius: 8px;
  background: transparent; color: var(--ink-faint);
  cursor: pointer;
  transition: color 0.18s, background 0.18s;
}
.stale-close:hover { color: var(--danger); background: rgba(255, 77, 109, 0.1); }
.stale-close:focus-visible { outline: 2px solid var(--accent-2); outline-offset: 3px; }

/* Під табличкою */
.controls { display: flex; align-items: center; gap: 10px; margin-top: 20px; }
.tally { flex: 1 1 auto; display: flex; align-items: baseline; gap: 10px; }
.tally-label { font-size: 11px; font-weight: 700; letter-spacing: 0.22em; text-transform: uppercase; color: var(--ink-muted); }
.tally-value { font-size: 18px; font-weight: 800; color: var(--ink); white-space: nowrap; }
.tally-total { color: var(--ink-faint); font-weight: 700; }
.hint { margin: 14px 0 0; font-size: 13px; line-height: 1.5; color: var(--ink-muted); }

/* Заглушка до формування */
.placeholder { position: relative; }
.overlay { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; padding: 16px; }
.overlay-card {
  width: 380px; max-width: 100%;
  display: flex; flex-direction: column; align-items: center; gap: 14px;
  text-align: center;
  padding: 26px;
  border-radius: var(--radius);
  background: rgba(10, 5, 24, 0.86);
  border: 1.5px solid var(--line-soft);
  backdrop-filter: blur(6px);
  box-shadow: 0 16px 40px rgba(0, 0, 0, 0.5);
}
.minus { font-size: 56px; line-height: 1; font-weight: 900; color: var(--accent-5); text-shadow: 0 0 18px rgba(255, 122, 69, 0.55); }
.overlay-title { font-size: 18px; font-weight: 700; line-height: 1.3; }
.overlay-text { margin: 0; font-size: 13.5px; line-height: 1.5; color: var(--ink-muted); }
.overlay-btn { margin-top: 4px; }
.dir-narrow { display: none; }

/* Стани завантаження/помилки */
.state { align-items: center; padding-top: 80px; }
.state-card {
  width: 420px; max-width: calc(100% - 32px);
  display: flex; flex-direction: column; align-items: center; gap: 14px; text-align: center;
  padding: 28px;
  border: 1.5px solid var(--line); border-radius: var(--radius);
  background: linear-gradient(180deg, rgba(24, 17, 48, 0.9) 0%, rgba(13, 8, 28, 0.94) 100%);
  box-shadow: 0 0 22px -12px var(--accent-3), 0 10px 30px rgba(0, 0, 0, 0.45);
}
.state-title { font-size: 18px; font-weight: 700; }
.state-text { margin: 0; font-size: 13.5px; line-height: 1.5; color: var(--ink-muted); }
.state-btn { text-decoration: none; }

/* Вужчі за макет екрани */
@media (max-width: 1220px) {
  .board { padding-left: 24px; padding-right: 24px; }
  .body { gap: 32px; }
  .play { flex: 1 1 640px; width: auto; max-width: 640px; }
  .side { flex: 0 1 400px; }
}
/* Колонкою: табличка зверху, варіанти під нею (власне рішення, макета 375px немає) */
@media (max-width: 960px) {
  .top { flex-direction: column; align-items: stretch; gap: 16px; }
  .share { width: 100%; }
  .body { flex-direction: column; align-items: stretch; gap: 28px; }
  .play { flex: none; max-width: 640px; width: 100%; margin: 0 auto; }
  .side { flex: none; width: 100%; max-width: 640px; margin: 0 auto; }
  .dir-wide { display: none; }
  .dir-narrow { display: inline; }
}
@media (max-width: 720px) {
  .board { padding: 24px 16px 48px; gap: 20px; }
  .h1 { font-size: 24px; }
  .share { flex-wrap: wrap; }
  .link { flex: 1 1 100%; }
  .share-btn { flex: 1 1 100%; }
  .banner { padding: 18px 16px; }
  .banner-title { font-size: 56px; }
  .banner-line { letter-spacing: 0.14em; }
  .stale { flex-wrap: wrap; padding: 12px; gap: 10px 12px; }
  .stale-text { flex: 1 1 calc(100% - 80px); }
  .stale .icon-btn { order: 3; flex: 1 1 auto; }
  .controls { flex-wrap: wrap; margin-top: 16px; }
  .tally { flex: 1 1 100%; }
  .controls .icon-btn { flex: 1 1 0; padding: 10px 8px; letter-spacing: 0.06em; font-size: 11px; white-space: normal; }
  .overlay { padding: 8px; }
  .overlay-card { padding: 18px 16px; gap: 10px; }
  .minus { font-size: 40px; }
  .overlay-title { font-size: 16px; }
  .overlay-text { font-size: 12.5px; }
}
</style>
