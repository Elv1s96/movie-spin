<script setup lang="ts">
// Сторінка «Слова» розділу «Картки»: статистика, форма нового слова й пул.
// Форма — CardWordForm.vue (вона ж у вікні редагування), рівень слова —
// CardReel.vue, список значень — CardSenses.vue. Гра — CardsGameView.vue.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { http, apiError } from '../api/http'
import { askConfirm, pendingConfirm } from '../lib/confirm'
import AppHeader from '../components/AppHeader.vue'
import CardReel from '../components/CardReel.vue'
import CardSenses from '../components/CardSenses.vue'
import CardWordForm from '../components/CardWordForm.vue'
import { LEARNED_BOX, MAX_BOX, cardStats, exportCards, type Card } from '../lib/cards'
import '../cards.css'

/** Скільки слів пулу показуємо за раз («Показати ще» додає стільки ж). */
const PAGE_SIZE = 20

const cards = ref<Card[]>([])
const geminiReady = ref(false)
const loading = ref(true)
const error = ref('')

const stats = computed(() => cardStats(cards.value, new Date()))
const allTags = computed(() => [...new Set(cards.value.flatMap((c) => c.tags))].sort((a, b) => a.localeCompare(b, 'uk')))

/** «1 слово», «3 слова», «12 слів». */
function wordsCount(n: number): string {
  const d = n % 10
  const dd = n % 100
  if (d === 1 && dd !== 11) return `${n} слово`
  if (d >= 2 && d <= 4 && (dd < 12 || dd > 14)) return `${n} слова`
  return `${n} слів`
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    const [list, config] = await Promise.all([
      http.get<Card[]>('/cards'),
      http.get<{ gemini: boolean }>('/cards/config'),
    ])
    cards.value = list.data
    geminiReady.value = config.data.gemini
  } catch (e) {
    error.value = apiError(e)
  } finally {
    loading.value = false
  }
}

function putCard(card: Card) {
  const i = cards.value.findIndex((c) => c.id === card.id)
  if (i >= 0) cards.value[i] = card
  else cards.value.unshift(card)
}

// ---------- Нове слово ----------

const newForm = ref<InstanceType<typeof CardWordForm> | null>(null)

/** «Слово вже є в пулі» → відкриваємо його картку на редагування. */
function editExisting(word: string) {
  const key = word.trim().replace(/\s+/g, ' ').toLowerCase()
  const card = cards.value.find((c) => c.word.toLowerCase() === key)
  if (card) void openEdit(card)
  else void load()
}

// ---------- Редагування у вікні ----------

const editCard = ref<Card | null>(null)
const editForm = ref<InstanceType<typeof CardWordForm> | null>(null)
const editModal = ref<HTMLElement | null>(null)
let returnFocus: HTMLElement | null = null

async function openEdit(card: Card) {
  returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
  editCard.value = card
  await nextTick()
  editModal.value?.focus()
}

function closeEdit() {
  editCard.value = null
  returnFocus?.focus()
  returnFocus = null
}

/** Закрити вікно; якщо у формі є незбережені зміни — спершу перепитати. */
async function requestCloseEdit() {
  const card = editCard.value
  if (!card || editForm.value?.saving) return
  if (editForm.value?.dirty) {
    const ok = await askConfirm({
      title: 'Закрити без збереження?',
      text: `Зміни у слові «${card.word}» не збережуться.`,
      confirmText: 'Закрити',
      cancelText: 'Повернутися',
      danger: true,
    })
    if (!ok) return
  }
  closeEdit()
}

function onEditSaved(card: Card) {
  putCard(card)
  closeEdit()
}

function onEditKeydown(e: KeyboardEvent) {
  // Поки поверх відкрите вікно підтвердження, клавіші належать йому.
  if (!editCard.value || pendingConfirm.value) return
  if (e.key === 'Escape') {
    e.preventDefault()
    void requestCloseEdit()
  } else if (e.key === 'Tab' && editModal.value) {
    // Фокус не виходить за межі вікна.
    const items = [...editModal.value.querySelectorAll<HTMLElement>(
      'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), summary, a[href]',
    )].filter((el) => el.offsetParent !== null)
    if (!items.length) return
    const first = items[0]
    const last = items[items.length - 1]
    const active = document.activeElement
    if (e.shiftKey && (active === first || active === editModal.value)) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && active === last) {
      e.preventDefault()
      first.focus()
    }
  }
}

// Поки вікно відкрите — сторінка під ним не прокручується.
watch(editCard, (open) => {
  document.documentElement.style.overflow = open ? 'hidden' : ''
  if (open) window.addEventListener('keydown', onEditKeydown)
  else window.removeEventListener('keydown', onEditKeydown)
})
onBeforeUnmount(() => {
  document.documentElement.style.overflow = ''
  window.removeEventListener('keydown', onEditKeydown)
})

// ---------- Видалення ----------

/** Слово, яке саме зараз видаляється: його рядок приглушений і не натискається. */
const removingId = ref<string | null>(null)

async function remove(card: Card) {
  const ok = await askConfirm({
    title: `Видалити слово «${card.word}»?`,
    text: `Разом із ним зникне прогрес повторення: рівень ${card.box} з ${MAX_BOX}.`,
    confirmText: 'Видалити',
    danger: true,
  })
  if (!ok) return
  removingId.value = card.id
  try {
    await http.delete(`/cards/${card.id}`)
    cards.value = cards.value.filter((c) => c.id !== card.id)
  } catch (e) {
    error.value = apiError(e)
  } finally {
    removingId.value = null
  }
}

// ---------- Пул ----------

const search = ref('')
const poolTag = ref<string | null>(null)
const limit = ref(PAGE_SIZE)

const visibleCards = computed(() => {
  const q = search.value.trim().toLowerCase()
  return cards.value.filter((c) => {
    if (poolTag.value && !c.tags.includes(poolTag.value)) return false
    if (!q) return true
    return (
      c.word.toLowerCase().includes(q) ||
      c.meanings.some((m) => (m.translation ?? '').toLowerCase().includes(q))
    )
  })
})
const shownCards = computed(() => visibleCards.value.slice(0, limit.value))

watch([search, poolTag], () => {
  limit.value = PAGE_SIZE
})
// Тег зник разом з останнім словом — фільтр за ним знімаємо.
watch(allTags, (tags) => {
  if (poolTag.value && !tags.includes(poolTag.value)) poolTag.value = null
})

function resetFilter() {
  search.value = ''
  poolTag.value = null
}

const nothingFound = computed(() => {
  const q = search.value.trim()
  const tag = poolTag.value
  if (q && tag) return { text: `Немає слів із «${q}» серед тегу «${tag}».`, button: 'Скинути пошук і тег' }
  if (q) return { text: `Немає слів із «${q}».`, button: 'Скинути пошук' }
  return { text: `Немає слів із тегом «${tag ?? ''}».`, button: 'Скинути тег' }
})

/** Коли повторити: «час повторити» й «нове» — позначками, решта — текстом. */
function due(card: Card): { badge: 'wait' | 'new' | null; text: string } {
  const ms = new Date(card.dueAt).getTime() - Date.now()
  if (ms <= 0) return card.lastReviewedAt ? { badge: 'wait', text: 'час повторити' } : { badge: 'new', text: 'нове' }
  const days = Math.ceil(ms / (24 * 60 * 60_000))
  return { badge: null, text: days <= 1 ? 'завтра' : `через ${days} дн.` }
}
const levelText = (card: Card) =>
  card.box >= LEARNED_BOX ? `вивчено, ${card.box} з ${MAX_BOX}` : `рівень ${card.box} з ${MAX_BOX}`

/** Переклади для короткого рядка; номер — лише коли значень кілька. */
function translations(card: Card): { n: number | null; text: string }[] {
  const many = card.meanings.length > 1
  return card.meanings.flatMap((m, i) => (m.translation ? [{ n: many ? i + 1 : null, text: m.translation }] : []))
}
const firstDefinition = (card: Card) => card.meanings.find((m) => m.definition)?.definition ?? null
/** Розгортати є сенс, коли всередині буде більше, ніж уже видно в рядку. */
const expandable = (card: Card) =>
  card.meanings.length > 1 || card.meanings.some((m) => m.definition || m.definitionTranslation)

// ---------- Експорт та імпорт ----------

const importInput = ref<HTMLInputElement | null>(null)
const importing = ref(false)
const ioNote = ref('')
const ioError = ref('')

function exportJson() {
  const now = new Date()
  const blob = new Blob([JSON.stringify(exportCards(cards.value, now), null, 2)], { type: 'application/json' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `kinoleso-cards-${now.toISOString().slice(0, 10)}.json`
  a.click()
  URL.revokeObjectURL(a.href)
  ioError.value = ''
  ioNote.value = `Експортовано: ${wordsCount(cards.value.length)}.`
}

async function importJson(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  ioNote.value = ''
  ioError.value = ''
  let data: unknown
  try {
    data = JSON.parse(await file.text())
  } catch {
    ioError.value = 'Це не JSON-файл: не вдалося його прочитати. Звірся з прикладом.'
    return
  }
  importing.value = true
  try {
    const res = await http.post<{ added: number; existing: number; repeated: number; invalid: number }>('/cards/import', data)
    const { added, existing, repeated, invalid } = res.data
    const parts = [added ? `Додано: ${wordsCount(added)}.` : 'Нових слів у файлі немає.']
    if (existing) parts.push(`Уже були в пулі: ${existing}.`)
    if (repeated) parts.push(`Повторів у файлі: ${repeated}.`)
    if (invalid) parts.push(`Рядків без слова: ${invalid}.`)
    ioNote.value = parts.join(' ')
    if (added) await load()
  } catch (err) {
    ioError.value = apiError(err)
  } finally {
    importing.value = false
  }
}

onMounted(load)
</script>

<template>
  <div class="page">
    <AppHeader />

    <main class="wrap cards-ui">
      <div class="head"><div class="eyebrow">Картки</div><h1>Слова</h1></div>

      <section class="card stats" aria-label="Статистика">
        <div class="stat"><b>{{ stats.total }}</b><span>у пулі</span></div>
        <div class="stat due"><b>{{ stats.due }}</b><span>на сьогодні</span></div>
        <div class="stat done"><b>{{ stats.learned }}</b><span>вивчено</span></div>
        <router-link v-if="stats.due" class="btn btn-primary push" :to="{ name: 'cards-game' }">
          Повторити {{ wordsCount(stats.due) }}
        </router-link>
        <router-link v-else-if="stats.total" class="btn push" :to="{ name: 'cards-game' }">Грати</router-link>
        <button v-else class="btn push" disabled>Грати</button>
      </section>

      <p v-if="error" class="err" role="alert">{{ error }}</p>
      <p v-if="loading" class="note">Завантаження…</p>

      <template v-else>
        <section class="card">
          <div class="row">
            <h2>Нове слово</h2>
            <span class="keys push"><kbd>Enter</kbd> заповнити, <kbd>Ctrl Enter</kbd> додати</span>
          </div>
          <CardWordForm
            ref="newForm" :all-tags="allTags" :gemini-ready="geminiReady"
            @saved="putCard" @edit-existing="editExisting"
          />
          <div class="row">
            <button class="btn btn-primary" :disabled="!newForm?.canSave" @click="newForm?.submit()">
              {{ newForm?.saving ? 'Додаю…' : 'Додати в пул' }}
            </button>
            <button class="btn btn-ghost" :disabled="!newForm?.dirty || newForm?.saving || newForm?.filling" @click="newForm?.reset()">
              Очистити
            </button>
          </div>
        </section>

        <section class="card pool">
          <div v-if="!cards.length" class="blank">
            <CardReel :level="0" :size="88" />
            <h3>Пул порожній</h3>
            <p class="note">
              Додай перше слово вище. Тут буде видно його значення і те, як воно запам'ятовується:
              кожна правильна відповідь у грі запалює ще один отвір бобіни.
            </p>
          </div>

          <template v-else>
            <div class="pool-head">
              <div class="row">
                <h2>Пул слів</h2>
                <span class="pill">{{ cards.length }}</span>
                <input v-model="search" class="field push" type="search" aria-label="Пошук" placeholder="Слово чи переклад…" />
              </div>
              <div v-if="allTags.length" class="row scroll-x">
                <button class="chip sm" :class="{ on: !poolTag }" :aria-pressed="!poolTag" @click="poolTag = null">усі</button>
                <button
                  v-for="t in allTags" :key="t" class="chip sm" :class="{ on: poolTag === t }" :aria-pressed="poolTag === t"
                  @click="poolTag = poolTag === t ? null : t"
                >{{ t }}</button>
              </div>
            </div>

            <div v-if="!visibleCards.length" class="blank found-none">
              <h3>Нічого не знайдено</h3>
              <p class="note">{{ nothingFound.text }}</p>
              <button class="btn btn-sm" @click="resetFilter">{{ nothingFound.button }}</button>
            </div>

            <template v-else>
              <ul class="words">
                <li v-for="c in shownCards" :key="c.id" class="wrow" :class="{ off: removingId === c.id }" :aria-busy="removingId === c.id || undefined">
                  <component :is="expandable(c) ? 'details' : 'div'" class="wrow-in" :class="{ multi: c.meanings.length > 1 }">
                    <component :is="expandable(c) ? 'summary' : 'div'" class="w-sum">
                      <CardReel :level="c.box" />
                      <span class="w-id">
                        <span class="w-word">{{ c.word }}</span>
                        <span v-if="c.transcription" class="w-ipa">{{ c.transcription }}</span>
                        <span v-if="c.tags.length" class="w-tags"><span v-for="t in c.tags" :key="t" class="tag">{{ t }}</span></span>
                      </span>
                      <span class="w-brief">
                        <span v-if="!c.meanings.length" class="note">без опису</span>
                        <template v-else>
                          <span v-if="translations(c).length" class="w-tr">
                            <template v-for="t in translations(c)" :key="t.n ?? 0"><sup v-if="t.n">{{ t.n }}</sup>{{ t.text }}{{ ' ' }}</template>
                          </span>
                          <span v-if="firstDefinition(c)" class="w-def">{{ firstDefinition(c) }}</span>
                        </template>
                      </span>
                      <svg v-if="expandable(c)" class="i caret" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 9l7 7 7-7" /></svg>
                    </component>
                    <CardSenses v-if="expandable(c)" :meanings="c.meanings" :show-translation="c.meanings.length > 1" />
                  </component>
                  <div class="w-side">
                    <div class="w-due">
                      <span :class="due(c).badge ? ['badge', due(c).badge] : null">{{ due(c).text }}</span>
                      <small>{{ levelText(c) }}</small>
                    </div>
                    <button class="icon-btn" :aria-label="`Редагувати ${c.word}`" title="Редагувати" @click="openEdit(c)">
                      <svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z" /></svg>
                    </button>
                    <button class="icon-btn del" :aria-label="`Видалити ${c.word}`" title="Видалити" @click="remove(c)">
                      <svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18" /><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" /><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" /></svg>
                    </button>
                  </div>
                </li>
              </ul>
              <div v-if="visibleCards.length > shownCards.length" class="more">
                <span class="note">Показано {{ shownCards.length }} із {{ visibleCards.length }}</span>
                <button class="btn btn-sm" @click="limit += PAGE_SIZE">Показати ще</button>
              </div>
            </template>
          </template>

          <div class="pool-io">
            <div class="row">
              <button class="btn btn-sm" :disabled="importing" @click="importInput?.click()">
                {{ importing ? 'Імпортую…' : 'Імпорт із JSON' }}
              </button>
              <button class="btn btn-sm" :disabled="!cards.length" @click="exportJson">Експорт у JSON</button>
              <a class="note io-example" href="/cards.example.json" download="cards.example.json">Приклад файлу</a>
              <input ref="importInput" type="file" accept=".json,application/json" hidden @change="importJson" />
            </div>
            <p v-if="ioError" class="err" role="alert">{{ ioError }}</p>
            <p v-else-if="ioNote" class="note" role="status">{{ ioNote }}</p>
            <p v-else class="note">Імпорт додає лише нові слова; ті, що вже є в пулі, лишаються як були.</p>
          </div>
        </section>
      </template>
    </main>

    <!-- Редагування слова — у вікні поверх сторінки -->
    <Teleport to="body">
      <div v-if="editCard" class="cards-ui overlay" @mousedown.self="requestCloseEdit">
        <div ref="editModal" class="modal wide" role="dialog" aria-modal="true" aria-labelledby="card-edit-title" tabindex="-1">
          <div class="modal-head">
            <CardReel :level="editCard.box" :size="36" />
            <h2 id="card-edit-title" class="modal-title">Редагувати слово</h2>
            <button class="icon-btn push" aria-label="Закрити" title="Закрити" @click="requestCloseEdit">
              <svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
          </div>
          <div class="modal-body">
            <CardWordForm
              ref="editForm" :key="editCard.id" :card="editCard" :all-tags="allTags" :gemini-ready="geminiReady"
              @saved="onEditSaved"
            />
          </div>
          <div class="modal-foot">
            <button class="btn btn-ghost" :disabled="editForm?.saving" @click="requestCloseEdit">Скасувати</button>
            <button class="btn btn-primary" :disabled="!editForm?.canSave" @click="editForm?.submit()">
              {{ editForm?.saving ? 'Зберігаю…' : 'Зберегти' }}
            </button>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.page { min-height: 100vh; }
.wrap { max-width: 980px; margin: 0 auto; padding: 40px 32px 72px; display: flex; flex-direction: column; gap: 22px; }
.head h1 { font-size: 30px; margin-top: 8px; color: var(--accent-2); text-shadow: 0 0 18px rgba(34, 224, 255, 0.4); }

/* Статистика + перехід до гри */
.card.stats { display: flex; flex-direction: row; align-items: center; gap: 0; padding: 18px 22px; }
.stat { display: flex; flex-direction: column; gap: 2px; padding: 0 30px; border-left: 1px dashed var(--line); }
.stat:first-child { padding-left: 0; border-left: none; }
.stat b { font-size: 26px; font-weight: 800; font-variant-numeric: tabular-nums; line-height: 1.2; }
.stat span { font-size: 13px; color: var(--ink-muted); }
.stat.due b { color: var(--accent-5); text-shadow: 0 0 16px rgba(255, 122, 69, 0.5); }
.stat.done b { color: var(--accent-4); text-shadow: 0 0 16px rgba(57, 255, 168, 0.4); }

/* Підказка про клавіші в заголовку форми */
.keys { font-size: 12px; color: var(--ink-muted); }
kbd {
  font-family: inherit; font-size: 11px; font-weight: 700; padding: 2px 7px;
  border: 1px solid var(--line); border-radius: 6px; color: var(--ink-dim);
}

/* Пул: рядок-картка слова */
.card.pool { padding: 0; gap: 0; overflow: hidden; }
.pool-head { display: flex; flex-direction: column; gap: 14px; padding: 22px 22px 16px; }
.pool-head .field { max-width: 340px; }
.scroll-x { gap: 8px; }
.words { list-style: none; }
.wrow { display: flex; align-items: flex-start; border-top: 1px solid rgba(140, 100, 255, 0.16); transition: background 0.18s, opacity 0.18s; }
.wrow:hover { background: rgba(255, 45, 149, 0.07); }
.wrow:hover .w-word { color: #ff5fae; text-shadow: 0 0 14px rgba(255, 45, 149, 0.45); }
.wrow.off { opacity: 0.4; pointer-events: none; }
.wrow-in { flex: 1; min-width: 0; }
.w-sum {
  display: grid; grid-template-columns: 44px 210px minmax(0, 1fr) 16px; gap: 0 18px; align-items: center;
  min-height: 80px; padding: 14px 14px 14px 22px; border-radius: 10px;
}
.w-sum:focus-visible { outline-offset: -4px; }
.w-id { display: flex; flex-direction: column; gap: 6px; min-width: 0; align-items: flex-start; }
.w-ipa { margin-top: -3px; font: 500 13px/1.3 'Noto Sans', 'Segoe UI', system-ui, sans-serif; color: var(--ink-muted); overflow-wrap: anywhere; }
.w-word { font-size: 18px; font-weight: 700; line-height: 1.25; overflow-wrap: anywhere; transition: color 0.18s; }
.w-tags { display: flex; flex-wrap: wrap; gap: 6px; }
.w-brief { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.w-tr { font-size: 15px; font-weight: 500; line-height: 1.4; color: var(--ink); overflow-wrap: anywhere; }
.w-tr sup { font-size: 11px; font-weight: 700; color: #b888ff; margin-right: 3px; }
.w-def { font-size: 13px; line-height: 1.45; color: var(--ink-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.w-sum .caret { color: var(--ink-muted); transition: transform 0.18s; }
details[open] > .w-sum .caret { transform: rotate(180deg); }
/* розгорнуте слово не повторює те, що видно у списку значень */
details[open] > .w-sum .w-def { display: none; }
details.multi[open] > .w-sum .w-tr { display: none; }
.w-side { flex: 0 0 260px; display: flex; align-items: center; gap: 8px; min-height: 80px; padding: 0 22px 0 8px; }
.w-due { flex: 1; display: flex; flex-direction: column; align-items: flex-start; gap: 5px; font-size: 13px; font-weight: 600; color: var(--ink-dim); }
.w-due small { font-size: 12px; font-weight: 500; color: var(--ink-muted); }
.wrow .senses { margin: 0 0 14px 84px; border-top: 1px dashed var(--line-soft); }
.pool-io { display: flex; flex-direction: column; gap: 10px; padding: 16px 22px 18px; border-top: 1px solid rgba(140, 100, 255, 0.16); }
.pool-io .row { flex-wrap: wrap; gap: 10px; }
.io-example { color: var(--accent-2); text-decoration: underline; text-underline-offset: 3px; }
.more { display: flex; align-items: center; justify-content: center; gap: 14px; padding: 16px; border-top: 1px solid rgba(140, 100, 255, 0.16); }
.blank { display: flex; flex-direction: column; align-items: center; gap: 14px; padding: 44px 24px 52px; text-align: center; }
.blank h3 { font-size: 18px; }
.blank .note { max-width: 420px; }
.blank.found-none { border-top: 1px solid var(--line-soft); }

/* Вікно редагування: шапка, тіло з прокруткою, підвал */
.overlay {
  position: fixed; inset: 0; z-index: 100;
  background: rgba(4, 2, 12, 0.78); backdrop-filter: blur(6px);
  display: flex; align-items: center; justify-content: center; padding: 20px;
}
.modal {
  display: flex; flex-direction: column; outline: none;
  background: linear-gradient(180deg, #1a1338 0%, #100a26 100%);
  border: 1.5px solid var(--line); border-radius: 16px;
  box-shadow: 0 0 40px -10px var(--accent-3), 0 24px 60px rgba(0, 0, 0, 0.65);
}
.modal.wide { width: min(760px, 100%); max-height: 100%; padding: 0; gap: 0; }
.modal-title { font-size: 18px; font-weight: 700; line-height: 1.3; }
.modal-head, .modal-foot { display: flex; align-items: center; gap: 14px; padding: 18px 24px; }
.modal-head { border-bottom: 1px solid var(--line-soft); }
.modal-foot { border-top: 1px solid var(--line-soft); justify-content: flex-end; gap: 10px; }
.modal-body { display: flex; flex-direction: column; gap: 14px; padding: 20px 24px; overflow-y: auto; min-height: 0; }

@media (max-width: 720px) {
  .wrap { padding: 24px 16px 56px; gap: 20px; }
  .keys { display: none; }
  .card.stats { flex-wrap: wrap; gap: 16px 0; padding: 18px 16px; }
  .stat { flex: 1; padding: 0 0 0 14px; }
  .stat span { font-size: 12px; }
  .stats .btn { width: 100%; margin: 0; padding: 14px; }
  .pool-head { padding: 18px 16px 14px; }
  .pool-head .field { max-width: none; }
  .scroll-x { flex-wrap: nowrap; overflow-x: auto; margin: 0 -16px; padding: 2px 16px; scrollbar-width: none; }
  .scroll-x::-webkit-scrollbar { display: none; }
  .wrow { flex-direction: column; align-items: stretch; }
  .w-sum { grid-template-columns: 44px minmax(0, 1fr) 16px; gap: 6px 14px; padding: 16px 16px 6px; min-height: 0; align-items: start; }
  .w-sum .reel { grid-row: 1 / span 2; }
  .w-sum .caret { grid-column: 3; grid-row: 1; margin-top: 4px; }
  .w-brief { grid-column: 2 / -1; }
  .w-def { white-space: normal; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
  .w-side { flex: none; min-height: 0; padding: 4px 16px 14px 74px; }
  .w-due { flex-direction: row; align-items: center; flex-wrap: wrap; gap: 4px 10px; }
  .wrow .senses { margin: 6px 16px 8px 74px; }
  /* на телефоні вікно — на весь екран */
  .overlay { padding: 0; align-items: stretch; }
  .modal.wide { width: 100%; border: none; border-radius: 0; }
  .modal-head, .modal-foot { padding: 14px 16px; }
  .modal-body { padding: 16px; flex: 1; }
  .modal-foot .btn { flex: 1; }
}
</style>
