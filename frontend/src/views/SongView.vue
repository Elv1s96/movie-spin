<script setup lang="ts">
// Текст пісні з перекладом. Слова, прив'язані до карток, підсвічені: клік
// відкриває вікно з повним описом слова. У режимі редагування можна вибрати
// слово чи фразу й створити з неї картку (форма та сама, що в «Картках»)
// або прив'язати до картки, яка вже є в пулі.
// Дизайн — design/Кінолесо · Пісні.html.
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import axios from 'axios'
import { http, apiError } from '../api/http'
import { askConfirm } from '../lib/confirm'
import { useAuthStore } from '../stores/auth'
import AppHeader from '../components/AppHeader.vue'
import CardsModal from '../components/CardsModal.vue'
import CardWordForm from '../components/CardWordForm.vue'
import type { Card } from '../lib/cards'
import { findSuggestions, linePieces, pickWord, plural, type Piece, type Range, type Song, type SongMark } from '../lib/songs'
import '../cards.css'

const LAYOUT_KEY = 'spin_songs_layout'
const PLATES_KEY = 'spin_songs_boxed'
type Layout = 'columns' | 'stacked'

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()

const song = ref<Song | null>(null)
const loading = ref(true)
const error = ref('')
const notFound = ref(false)

/** Пул карток і доступність Gemini — потрібні лише для редагування. */
const cards = ref<Card[]>([])
const geminiReady = ref(false)
const canEdit = computed(() => auth.hasModule('cards'))
const editing = ref(false)

const layout = ref<Layout>(localStorage.getItem(LAYOUT_KEY) === 'stacked' ? 'stacked' : 'columns')
watch(layout, (v) => localStorage.setItem(LAYOUT_KEY, v))
/** Кожен рядок із перекладом — окремою плашкою, щоб легше було стежити за текстом. */
const plates = ref(localStorage.getItem(PLATES_KEY) === '1')
watch(plates, (v) => localStorage.setItem(PLATES_KEY, v ? '1' : '0'))

async function load() {
  loading.value = true
  error.value = ''
  try {
    const id = String(route.params.id)
    const [songRes, cardsRes, config] = await Promise.all([
      http.get<Song>(`/songs/${id}`),
      canEdit.value ? http.get<Card[]>('/cards') : null,
      canEdit.value ? http.get<{ gemini: boolean }>('/cards/config') : null,
    ])
    song.value = songRes.data
    cards.value = cardsRes?.data ?? []
    geminiReady.value = config?.data.gemini ?? false
    if (route.query.edit && canEdit.value) {
      editing.value = true
      void router.replace({ query: {} })
    }
  } catch (e) {
    if (axios.isAxiosError(e) && (e.response?.status === 404 || e.response?.status === 403)) notFound.value = true
    else error.value = apiError(e)
  } finally {
    loading.value = false
  }
}

/** Оновлена пісня з бекенду: разом із нею приходять картки з уже доданим тегом. */
function putSong(next: Song) {
  song.value = next
  for (const card of next.cards) {
    const i = cards.value.findIndex((c) => c.id === card.id)
    if (i >= 0) cards.value[i] = card
    else cards.value.unshift(card)
  }
}

// ---------- Текст ----------

const cardById = computed(() => new Map((song.value?.cards ?? []).map((c) => [c.id, c])))

const rows = computed(() => {
  const s = song.value
  if (!s) return []
  const byLine = new Map<number, SongMark[]>()
  // Підсвічення без картки (її щойно видалили деінде) не показуємо.
  for (const m of s.marks) {
    if (!cardById.value.has(m.cardId)) continue
    byLine.set(m.line, [...(byLine.get(m.line) ?? []), m])
  }
  return s.lines.map((l, i) => ({
    index: i,
    translation: l.translation,
    empty: !l.original,
    pieces: linePieces(l.original, byLine.get(i) ?? []),
  }))
})

/** Рядки, зібрані в куплети; пісня без поділу — один куплет без назви. */
const groups = computed(() => {
  const sections = song.value?.sections
  if (!sections?.length) return [{ key: 0, title: '', performers: [] as string[], rows: rows.value }]
  return sections.map((sec) => ({
    key: sec.start,
    title: sec.title,
    performers: sec.performers,
    rows: rows.value.slice(sec.start, sec.start + sec.count),
  }))
})

const markedWords = computed(() => new Set((song.value?.marks ?? []).map((m) => m.cardId)).size)
/** Підзаголовок: «4 куплети, 13 слів у картках». */
const summary = computed(() => {
  const s = song.value
  if (!s) return ''
  const size = s.sections?.length
    ? plural(s.sections.length, 'куплет', 'куплети', 'куплетів')
    : plural(s.lines.filter((l) => l.original).length, 'рядок', 'рядки', 'рядків')
  return markedWords.value ? `${size}, ${plural(markedWords.value, 'слово', 'слова', 'слів')} у картках` : size
})

// ---------- Вибір слова чи фрази ----------

const selection = ref<Range | null>(null)
const busy = ref(false)
const actionError = ref('')

const selectedText = computed(() => {
  const sel = selection.value
  return sel && song.value ? song.value.lines[sel.line].original.slice(sel.start, sel.end) : ''
})
const fold = (s: string) => s.trim().replace(/\s+/g, ' ').replace(/’/g, "'").toLowerCase()
const findCard = (word: string) => cards.value.find((c) => fold(c.word) === fold(word)) ?? null
/** Картка, що вже є в пулі з точно таким словом. */
const existingCard = computed(() => (selectedText.value ? findCard(selectedText.value) : null))

function onWord(line: number, piece: Piece) {
  if (!song.value || busy.value) return
  actionError.value = ''
  selection.value = pickWord(selection.value, { line, start: piece.start, end: piece.end }, song.value.marks.filter((m) => m.line === line))
}
const inSelection = (line: number, piece: Piece) => {
  const sel = selection.value
  return !!sel && sel.line === line && piece.start >= sel.start && piece.end <= sel.end
}
/** Класи слова в режимі вибору: вибране, а також перше й останнє у фразі (для заокруглень). */
function wordClass(line: number, piece: Piece) {
  const sel = selection.value
  const on = inSelection(line, piece)
  return { sel: on, first: on && piece.start === sel?.start, last: on && piece.end === sel?.end }
}

watch(editing, (on) => {
  selection.value = null
  actionError.value = ''
  if (!on) newWord.value = null
})

async function addMarks(marks: (Range & { cardId: string })[]) {
  if (!song.value) return false
  busy.value = true
  actionError.value = ''
  try {
    putSong((await http.post<Song>(`/songs/${song.value.id}/marks`, { marks })).data)
    return true
  } catch (e) {
    actionError.value = apiError(e)
    return false
  } finally {
    busy.value = false
  }
}

async function linkSelection(card: Card) {
  const sel = selection.value
  if (!sel) return
  if (await addMarks([{ ...sel, cardId: card.id }])) selection.value = null
}

// ---------- Нова картка з вибраного ----------

/** Слово, з яким відкрито форму нової картки; null — вікно закрите. */
const newWord = ref<string | null>(null)
const newForm = ref<InstanceType<typeof CardWordForm> | null>(null)
const allTags = computed(() => [...new Set(cards.value.flatMap((c) => c.tags))].sort((a, b) => a.localeCompare(b, 'uk')))

function openNew() {
  if (selectedText.value) newWord.value = selectedText.value
}

async function closeNew() {
  if (newForm.value?.saving) return
  if (newForm.value?.dirty) {
    const ok = await askConfirm({
      title: 'Закрити без збереження?',
      text: 'Картка не створиться, слово лишиться непідсвіченим.',
      confirmText: 'Закрити',
      cancelText: 'Повернутися',
      danger: true,
    })
    if (!ok) return
  }
  newWord.value = null
}

async function onCardSaved(card: Card) {
  cards.value.unshift(card)
  newWord.value = null
  await linkSelection(card)
}

/** У формі вписали слово, яке вже є в пулі (напр. базову форму) — прив'язуємо до нього. */
async function onLinkExisting(word: string) {
  let card = findCard(word)
  if (!card) {
    // Картку могли додати в іншій вкладці — перечитуємо пул.
    try {
      cards.value = (await http.get<Card[]>('/cards')).data
      card = findCard(word)
    } catch (e) {
      actionError.value = apiError(e)
    }
  }
  newWord.value = null
  if (card) await linkSelection(card)
}

// ---------- Слова, які вже є в картках ----------

/** Непідсвічені місця тексту, де трапляються слова з карток. */
const suggestions = computed(() =>
  canEdit.value && song.value ? findSuggestions(song.value.lines, song.value.marks, cards.value) : [],
)
/** Ті самі місця, зібрані по картках: один чипс — одне слово. */
const known = computed(() => {
  const ids = [...new Set(suggestions.value.map((s) => s.cardId))]
  return ids.flatMap((id) => {
    const card = cards.value.find((c) => c.id === id)
    return card ? [{ id, word: card.word }] : []
  })
})

async function linkKnown(cardId?: string) {
  selection.value = null
  await addMarks(cardId ? suggestions.value.filter((s) => s.cardId === cardId) : suggestions.value)
}

// ---------- Вікно слова ----------

const openMark = ref<SongMark | null>(null)
const openCard = computed(() => (openMark.value ? cardById.value.get(openMark.value.cardId) ?? null : null))

async function removeMark() {
  const mark = openMark.value
  if (!mark || !song.value) return
  busy.value = true
  try {
    putSong((await http.delete<Song>(`/songs/${song.value.id}/marks/${mark.id}`)).data)
    openMark.value = null
  } catch (e) {
    actionError.value = apiError(e)
    openMark.value = null
  } finally {
    busy.value = false
  }
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && selection.value && !newWord.value && !openMark.value) selection.value = null
}

// Смуга керування липне під шапкою сайту; висота шапки різна на телефоні й комп'ютері.
const headerHeight = ref(0)
let headerWatch: ResizeObserver | null = null

onMounted(() => {
  window.addEventListener('keydown', onKeydown)
  const header = document.querySelector<HTMLElement>('.topbar')
  if (header) {
    headerWatch = new ResizeObserver(() => (headerHeight.value = header.offsetHeight))
    headerWatch.observe(header)
    headerHeight.value = header.offsetHeight
  }
  void load()
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  headerWatch?.disconnect()
})
</script>

<template>
  <div class="page" :style="{ '--header-h': `${headerHeight}px` }">
    <AppHeader />

    <main class="wrap cards-ui" :class="[layout === 'stacked' ? 'under' : 'cols', { plates, picking: editing, 'has-bar': selection }]">
      <div class="head song-head">
        <router-link class="back" :to="{ name: 'songs' }">
          <svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M19 12H5M11 6l-6 6 6 6" /></svg>Усі пісні
        </router-link>
        <template v-if="song">
          <h1 lang="en">{{ song.title }}</h1>
          <p class="song-by" :class="{ solo: !song.artist }">{{ song.artist }} <span>{{ summary }}</span></p>
        </template>
      </div>

      <p v-if="loading" class="note">Завантаження…</p>
      <p v-else-if="notFound" class="note">Такої пісні немає.</p>
      <p v-else-if="error" class="err" role="alert">{{ error }}</p>

      <template v-else-if="song">
        <!-- Липка смуга керування читанням -->
        <div v-if="!editing" class="reader-bar">
          <div class="seg" role="group" aria-label="Розкладка">
            <button type="button" class="chip" :class="{ on: layout === 'columns' }" :aria-pressed="layout === 'columns'" @click="layout = 'columns'">Двома колонками</button>
            <button type="button" class="chip" :class="{ on: layout === 'stacked' }" :aria-pressed="layout === 'stacked'" @click="layout = 'stacked'">Переклад під рядком</button>
          </div>
          <div class="opt">
            <button type="button" class="switch" :class="{ on: plates }" role="switch" :aria-checked="plates" aria-label="Виділяти рядки" @click="plates = !plates"><span /></button>
            Виділяти рядки
          </div>
          <button v-if="canEdit" type="button" class="btn btn-sm" @click="editing = true">Вибрати слова</button>
        </div>
        <div v-else class="reader-bar on">
          <p class="pick-hint">
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M5 3l14 8-6 2-3 6z" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" /></svg>
            Натисни слово або кілька слів поспіль
          </p>
          <button type="button" class="btn btn-sm" @click="editing = false">Готово</button>
        </div>

        <div v-if="known.length && !editing" class="aside known">
          <p>У картках уже є слова з цього тексту:</p>
          <button v-for="k in known.slice(0, 12)" :key="k.id" type="button" class="chip add" lang="en" :disabled="busy" @click="linkKnown(k.id)">+ {{ k.word }}</button>
          <span v-if="known.length > 12" class="note">і ще {{ known.length - 12 }}</span>
          <button type="button" class="btn btn-sm" :disabled="busy" @click="linkKnown()">Підсвітити всі</button>
        </div>
        <p v-if="!canEdit" class="note">Щоб додавати слова з тексту в картки, потрібен доступ до розділу «Картки».</p>
        <p v-if="actionError && !selection" class="err" role="alert">{{ actionError }}</p>

        <div class="lyrics">
          <section v-for="g in groups" :key="g.key">
            <div v-if="g.title" class="stanza-head">
              <h2>{{ g.title }}</h2>
              <p v-if="g.performers.length">{{ g.performers.join(', ') }}</p>
            </div>
            <div class="stanza-lines">
              <template v-for="r in g.rows" :key="r.index">
                <div v-if="r.empty" class="blank" />
                <div v-else class="pair">
                  <p class="orig" lang="en">
                    <template v-for="p in r.pieces" :key="p.start">
                      <!-- span, а не button: кнопка не переноситься разом із сусідніми розділовими знаками -->
                      <span
                        v-if="p.kind === 'mark'" class="word linked" role="button" tabindex="0"
                        :title="cardById.get(p.mark!.cardId)?.meanings[0]?.translation ?? undefined"
                        @click="openMark = p.mark!" @keydown.enter.prevent="openMark = p.mark!" @keydown.space.prevent="openMark = p.mark!"
                      >{{ p.text }}</span>
                      <span
                        v-else-if="p.kind === 'word' && editing" class="word" role="button" tabindex="0"
                        :class="wordClass(r.index, p)" :aria-pressed="inSelection(r.index, p)"
                        @click="onWord(r.index, p)" @keydown.enter.prevent="onWord(r.index, p)" @keydown.space.prevent="onWord(r.index, p)"
                      >{{ p.text }}</span>
                      <span v-else :class="{ gap: editing, sel: editing && inSelection(r.index, p) }">{{ p.text }}</span>
                    </template>
                  </p>
                  <p class="trans">{{ r.translation }}</p>
                </div>
              </template>
            </div>
          </section>
        </div>
      </template>
    </main>

    <!-- Панель дій над вибраним: займає власне місце внизу екрана -->
    <div v-if="selection && !newWord" class="cards-ui pickbar" role="region" aria-label="Дії з вибраним">
      <div class="pickbar-in">
        <div class="pickbar-word">
          <span>Вибрано</span>
          <b lang="en">{{ selectedText }}</b>
          <p v-if="actionError" class="err" role="alert">{{ actionError }}</p>
          <p v-else-if="existingCard" class="note">Таке слово вже є в картках.</p>
        </div>
        <div class="pickbar-act">
          <button type="button" class="btn btn-ghost" :disabled="busy" @click="selection = null">Зняти вибір</button>
          <button v-if="existingCard" type="button" class="btn btn-primary" :disabled="busy" @click="linkSelection(existingCard)">
            {{ busy ? 'Підсвічую…' : 'Підсвітити' }}
          </button>
          <button v-else type="button" class="btn btn-primary" :disabled="busy" @click="openNew">Нова картка</button>
        </div>
      </div>
    </div>

    <!-- Нова картка з вибраного слова -->
    <CardsModal v-if="newWord" title="Нова картка" wide @close="closeNew">
      <template #head>
        <p class="eyebrow">Нова картка</p>
        <p class="dict-word" lang="en">{{ newWord }}</p>
      </template>
      <div class="dict-form">
        <p class="note">
          Слово взято з тексту. Якщо треба, зміни його на початкову форму: у пісні підсвіченим лишиться те, що ти вибрав.
        </p>
        <CardWordForm
          ref="newForm" :initial-word="newWord" :all-tags="allTags" :gemini-ready="geminiReady"
          existing-label="Прив'язати до нього"
          @saved="onCardSaved" @edit-existing="onLinkExisting"
        />
      </div>
      <template #foot>
        <button class="btn btn-ghost" :disabled="newForm?.saving" @click="closeNew">Скасувати</button>
        <button class="btn btn-primary" :disabled="!newForm?.canSave" @click="newForm?.submit()">
          {{ newForm?.saving ? 'Зберігаю…' : 'Зберегти' }}
        </button>
      </template>
    </CardsModal>

    <!-- Словникова картка підсвіченого слова -->
    <CardsModal v-if="openMark && openCard" :title="openCard.word" @close="openMark = null">
      <template #head>
        <p class="dict-word" lang="en">{{ openCard.word }}</p>
        <p v-if="openCard.transcription" class="dict-ipa">{{ openCard.transcription }}</p>
      </template>
      <ol v-if="openCard.meanings.length" class="dict-senses">
        <li v-for="m in openCard.meanings" :key="m.id">
          <p v-if="m.translation" class="dict-ua">{{ m.translation }}</p>
          <p v-if="m.definition" class="dict-def" lang="en">{{ m.definition }}</p>
          <p v-if="m.definitionTranslation" class="dict-ex">{{ m.definitionTranslation }}</p>
        </li>
      </ol>
      <p v-else class="note dict-none">У картці ще немає опису.</p>
      <div v-if="openCard.tags.length" class="dict-tags">
        <span v-for="t in openCard.tags" :key="t" class="tag">{{ t }}</span>
      </div>
      <template v-if="editing" #foot>
        <button class="btn btn-ghost" :disabled="busy" @click="removeMark">Прибрати підсвічення</button>
      </template>
    </CardsModal>
  </div>
</template>

<style scoped>
.page { min-height: 100vh; }
.wrap { max-width: 980px; margin: 0 auto; padding: 40px 32px 72px; display: flex; flex-direction: column; gap: 22px; }
.wrap.has-bar { padding-bottom: 150px; }

.back { display: inline-flex; align-items: center; gap: 8px; text-decoration: none; font-size: 13px; font-weight: 600; color: var(--ink-muted); transition: color 0.18s; }
.back:hover { color: var(--accent-2); }
.song-head h1 { font-size: 38px; line-height: 1.12; margin-top: 18px; color: var(--accent-2); text-shadow: 0 0 18px rgba(34, 224, 255, 0.4); overflow-wrap: anywhere; }
.song-by { margin-top: 8px; font-size: 16px; font-weight: 600; color: var(--ink); }
.song-by > span { font-weight: 500; font-size: 14px; color: var(--ink-muted); margin-left: 12px; }
.song-by.solo > span { margin-left: 0; }

/* Липка смуга керування читанням */
.reader-bar {
  position: sticky; top: var(--header-h, 0px); z-index: 4;
  display: flex; align-items: center; gap: 10px 22px; flex-wrap: wrap;
  margin: 0 -14px; padding: 12px 14px; border-radius: 14px;
  background: rgba(14, 8, 34, 0.94); border: 1px solid var(--line-soft);
  transition: border-color 0.18s, box-shadow 0.18s;
}
.reader-bar .seg { display: flex; gap: 8px; }
.reader-bar .opt { display: inline-flex; align-items: center; gap: 10px; font-size: 13px; font-weight: 600; color: var(--ink-dim); }
.reader-bar .btn { margin-left: auto; }
.reader-bar.on { border-color: var(--accent-2); box-shadow: 0 8px 24px -10px rgba(34, 224, 255, 0.55); }
.pick-hint { display: flex; align-items: center; gap: 10px; font-size: 14px; line-height: 1.45; color: var(--ink); }
.pick-hint svg { flex: 0 0 auto; color: var(--accent-2); }

.switch { position: relative; flex: 0 0 auto; width: 50px; height: 28px; border-radius: 999px; padding: 0; cursor: pointer; border: 1.5px solid var(--line); background: rgba(10, 5, 24, 0.6); transition: border-color 0.18s, background 0.18s, box-shadow 0.18s; }
.switch span { position: absolute; top: 3.5px; left: 3.5px; width: 18px; height: 18px; border-radius: 50%; background: var(--ink-faint); transition: left 0.18s; }
.switch.on { border-color: var(--accent); background: rgba(255, 45, 149, 0.25); box-shadow: 0 0 12px rgba(255, 45, 149, 0.4); }
.switch.on span { left: 25px; background: var(--accent); box-shadow: 0 0 8px var(--accent); }
.switch:focus-visible { outline: 2px solid var(--accent-2); outline-offset: 3px; }

/* Підказка про слова, що вже є в картках */
.known {
  display: flex; flex-direction: row; align-items: center; flex-wrap: wrap; gap: 10px 12px; padding: 14px 16px;
  border: 1px dashed var(--line); border-radius: 12px; background: rgba(34, 224, 255, 0.04);
}
.known p { font-size: 13px; line-height: 1.5; color: var(--ink-dim); }
.known .btn { margin-left: auto; }

/* Куплет */
.lyrics { display: flex; flex-direction: column; gap: 46px; padding-top: 14px; }
.stanza-head { display: flex; align-items: baseline; gap: 14px; margin-bottom: 12px; }
.stanza-head h2 { font-size: 12px; font-weight: 700; letter-spacing: 0.16em; text-transform: uppercase; color: var(--ink-dim); }
.stanza-head p { font-size: 13px; font-weight: 500; color: var(--ink-muted); }
.stanza-head::after { content: ''; flex: 1; height: 1px; align-self: center; background: linear-gradient(90deg, var(--line), transparent); }
/* порожній рядок у пісні без куплетів — проміжок між строфами */
.blank { height: 28px; }

/* Пара «рядок + переклад». Базовий вигляд — двома колонками:
   спільна базова лінія і тонка риска між парами */
.pair {
  display: grid; grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr); column-gap: 32px; align-items: baseline;
  padding: 11px 14px; margin: 0 -14px; border-radius: 10px; transition: background 0.18s;
}
.pair + .pair { box-shadow: 0 -1px 0 rgba(140, 100, 255, 0.13); }
.pair:hover { background: rgba(163, 91, 255, 0.1); }
.orig { font-size: 18px; line-height: 1.5; font-weight: 600; color: var(--ink); text-wrap: balance; overflow-wrap: anywhere; }
.trans { font-size: 16px; line-height: 1.5; font-weight: 400; color: var(--ink-dim); text-wrap: balance; overflow-wrap: anywhere; }

/* Переклад під рядком: щільно під оригіналом, між парами проміжок більший */
.under .stanza-head { justify-content: center; margin-bottom: 16px; }
.under .stanza-head::before { content: ''; flex: 1; height: 1px; align-self: center; background: linear-gradient(270deg, var(--line), transparent); }
.under .stanza-lines { display: flex; flex-direction: column; align-items: center; gap: 6px; }
.under .pair { display: block; text-align: center; max-width: 720px; margin: 0; padding: 7px 18px 9px; }
.under .pair + .pair { box-shadow: none; }
.under .orig { font-size: 21px; line-height: 1.4; }
.under .trans { font-size: 15px; line-height: 1.45; margin-top: 1px; }

/* «Виділяти рядки»: без рамок; у колонках плашка тане в бік перекладу,
   під рядком має довжину самого рядка */
.plates .stanza-lines { display: flex; flex-direction: column; gap: 6px; }
.plates .pair, .plates .pair + .pair { box-shadow: none; }
.plates .pair {
  padding-top: 12px; padding-bottom: 12px; border-radius: 12px;
  background: linear-gradient(90deg, rgba(163, 91, 255, 0.2) 0%, rgba(163, 91, 255, 0.11) 48%, rgba(163, 91, 255, 0.02) 100%);
}
.plates .pair:hover { background: linear-gradient(90deg, rgba(163, 91, 255, 0.3) 0%, rgba(163, 91, 255, 0.18) 48%, rgba(163, 91, 255, 0.06) 100%); }
.plates.under .stanza-lines { gap: 10px; }
.plates.under .pair { width: fit-content; padding: 11px 26px 13px; border-radius: 14px; background: linear-gradient(180deg, rgba(163, 91, 255, 0.2) 0%, rgba(163, 91, 255, 0.07) 100%); }
.plates.under .pair:hover { background: linear-gradient(180deg, rgba(163, 91, 255, 0.3) 0%, rgba(163, 91, 255, 0.13) 100%); }

/* Слово з картки: клікабельне = бірюзове, у спокої без світіння */
.word { cursor: pointer; border-radius: 4px; -webkit-box-decoration-break: clone; box-decoration-break: clone; transition: color 0.18s, background 0.18s, text-shadow 0.18s; }
.word.linked {
  color: color-mix(in srgb, var(--accent-2) 42%, var(--ink));
  text-decoration: underline; text-decoration-color: color-mix(in srgb, var(--accent-2) 62%, transparent);
  text-decoration-thickness: 1.5px; text-underline-offset: 5px;
}
.word.linked:hover { color: var(--accent-2); text-decoration-color: var(--accent-2); background: rgba(34, 224, 255, 0.1); text-shadow: 0 0 12px rgba(34, 224, 255, 0.5); }
.word:focus-visible { outline: 2px solid var(--accent-2); outline-offset: 2px; }

/* Режим «Вибрати слова»: слова підкреслені пунктиром, вибране — рожеве */
.picking .lyrics { gap: 40px; }
.picking .trans { color: var(--ink-muted); }
.picking .pair:hover { background: none; }
.picking.plates .pair:hover { background: linear-gradient(90deg, rgba(163, 91, 255, 0.2), rgba(163, 91, 255, 0.02)); }
.picking.plates.under .pair:hover { background: linear-gradient(180deg, rgba(163, 91, 255, 0.2) 0%, rgba(163, 91, 255, 0.07) 100%); }
.picking .word {
  padding: 3px 0; text-decoration: underline dotted; text-decoration-color: color-mix(in srgb, var(--accent-2) 55%, transparent);
  text-decoration-thickness: 1.5px; text-underline-offset: 5px;
}
.picking .word.linked { text-decoration-style: solid; }
.picking .word:hover { color: var(--accent-2); background: rgba(34, 224, 255, 0.12); }
.picking .word.sel, .gap.sel {
  color: var(--accent); background: color-mix(in srgb, var(--accent) 20%, var(--bg-2)); text-decoration: none;
  border-radius: 0; padding: 3px 0 3px 1px; margin-left: -1px;
  box-shadow: 0 2px 0 var(--accent); text-shadow: 0 0 14px rgba(255, 45, 149, 0.45);
}
.gap.sel { white-space: pre-wrap; }
.picking .word.sel.first { border-radius: 6px 0 0 0; padding-left: 3px; margin-left: -3px; }
.picking .word.sel.last { border-radius: 0 6px 0 0; padding-right: 3px; margin-right: -3px; }
.picking .word.sel.first.last { border-radius: 6px 6px 0 0; }

/* Панель дій над вибраним: на всю ширину внизу екрана; текст над нею
   лишається видимим завдяки нижньому відступу сторінки (.has-bar) */
.pickbar { position: fixed; left: 0; right: 0; bottom: 0; z-index: 30; border-top: 1.5px solid var(--line); background: rgba(16, 9, 36, 0.98); box-shadow: 0 -10px 34px -14px var(--accent-3); }
.pickbar-in { max-width: 980px; margin: 0 auto; padding: 14px 32px; display: flex; align-items: center; gap: 12px 20px; }
.pickbar-word { min-width: 0; flex: 1; }
.pickbar-word > span { display: block; font-size: 11px; font-weight: 700; letter-spacing: 0.12em; text-transform: uppercase; color: var(--ink-muted); }
.pickbar-word b { display: block; margin-top: 3px; font-size: 18px; line-height: 1.3; font-weight: 700; color: var(--accent); overflow-wrap: anywhere; }
.pickbar-word p { margin-top: 2px; font-size: 13px; }
.pickbar-act { display: flex; gap: 10px; }

/* Вміст вікон (рамку й верх малює CardsModal) */
.dict-word { font-size: 32px; line-height: 1.15; font-weight: 800; letter-spacing: -0.015em; overflow-wrap: anywhere; }
.eyebrow + .dict-word { margin-top: 8px; }
.dict-ipa { margin-top: 6px; font: 500 16px/1.3 'Noto Sans', 'Segoe UI', system-ui, sans-serif; color: var(--ink-dim); }
.dict-senses { list-style: none; padding: 0 28px; }
.dict-senses li { padding: 18px 0; border-top: 1px dashed var(--line); }
.dict-ua { font-size: 18px; line-height: 1.35; font-weight: 700; }
.dict-def { margin-top: 6px; font-size: 14px; line-height: 1.55; color: var(--ink-dim); }
.dict-ex { margin-top: 8px; font-size: 14px; line-height: 1.55; color: var(--ink-muted); }
.dict-senses li > p:first-child { margin-top: 0; }
.dict-none { padding: 0 28px 24px; }
.dict-tags { display: flex; flex-wrap: wrap; gap: 6px; padding: 0 28px 24px; }
.dict-form { display: flex; flex-direction: column; gap: 14px; padding: 4px 28px 26px; }

@media (max-width: 720px) {
  .wrap { padding: 24px 16px 48px; gap: 18px; }
  .wrap.has-bar { padding-bottom: 190px; }
  .song-head h1 { font-size: 30px; margin-top: 14px; }
  .song-by > span { display: block; margin: 4px 0 0; }
  .reader-bar { margin: 0 -16px; padding: 10px 16px; border-radius: 0; border-width: 1px 0; flex-wrap: nowrap; }
  .reader-bar .seg { display: none; }
  .reader-bar .btn { min-height: 44px; }
  .known .btn { margin-left: 0; }
  .lyrics { gap: 38px; padding-top: 8px; }
  /* На телефоні переклад завжди під рядком, навіть якщо збережено «двома колонками» */
  .cols .stanza-head { justify-content: center; }
  .cols .stanza-head::before { content: ''; flex: 1; height: 1px; align-self: center; background: linear-gradient(270deg, var(--line), transparent); }
  .cols .pair { display: block; margin: 0; padding: 8px 0 9px; text-align: center; }
  .cols .pair + .pair { box-shadow: none; }
  .cols .trans { font-size: 15px; }
  .cols.plates .pair { width: fit-content; margin: 0 auto; padding: 10px 18px 12px; background: linear-gradient(180deg, rgba(163, 91, 255, 0.2) 0%, rgba(163, 91, 255, 0.07) 100%); }
  .under .pair { padding: 7px 0 9px; }
  .under .orig { font-size: 19px; }
  .under .trans { font-size: 15px; }
  .plates.under .pair { padding: 10px 18px 12px; }
  .pickbar-in { flex-direction: column; align-items: stretch; padding: 12px 16px 16px; }
  .pickbar-act .btn { flex: 1; min-height: 46px; padding-left: 8px; padding-right: 8px; }
  .dict-word { font-size: 29px; }
  .dict-senses { padding: 0 20px; }
  .dict-none { padding: 0 20px 24px; }
  .dict-tags { padding: 0 20px 28px; }
  .dict-form { padding: 4px 20px 24px; }
}
</style>
