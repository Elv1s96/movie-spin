<script setup lang="ts">
// Форма слова розділу «Картки»: слово, автозаповнення (Gemini / Free
// Dictionary), значення й теги. Одна й та сама для нового слова (у картці на
// сторінці) і для редагування (у вікні) — рамку, заголовок і кнопки
// «Додати / Зберегти» малює батько, керуючи формою через defineExpose.
import { computed, nextTick, ref, watch } from 'vue'
import axios from 'axios'
import { http, apiError } from '../api/http'
import type { Card } from '../lib/cards'
import { formFields, sources, type Source, type SourceField } from '../lib/cardSources'

const MAX_MEANINGS = 8
const MAX_TAGS = 10

type FilledBy = Exclude<Source, 'manual'>
interface DraftMeaning {
  key: number
  translation: string
  definition: string
  definitionTranslation: string
  /** Звідки поле взяте під час автозаповнення; зникає, щойно поле правлять руками. */
  src: Partial<Record<SourceField, FilledBy>>
}
interface AutofillResponse {
  meanings: { definition: string | null; translation: string | null; definitionTranslation: string | null }[]
  transcription: string | null
  model: string | null
  warning?: string
}

const props = defineProps<{
  /** Слово, яке редагуємо; без нього форма додає нове. */
  card?: Card | null
  /** Усі теги пулу — щоб вибирати з наявних. */
  allTags: string[]
  /** Чи доступний Gemini цьому акаунту (GET /api/cards/config). */
  geminiReady: boolean
  /** Слово, з якого починає нова форма (напр. вибране в тексті пісні). */
  initialWord?: string
  /** Підпис кнопки біля «слово вже є в пулі»; типово — «Редагувати його». */
  existingLabel?: string
}>()
const emit = defineEmits<{
  saved: [card: Card]
  /** Слово вже є в пулі, і людина хоче відкрити його картку. */
  'edit-existing': [word: string]
}>()

const editing = computed(() => !!props.card)

let nextKey = 0
const blank = (): DraftMeaning => ({ key: nextKey++, translation: '', definition: '', definitionTranslation: '', src: {} })

const word = ref('')
const transcription = ref('')
const showTranscription = ref(false)
/** Транскрипція прийшла зі словника й ще не правлена руками. */
const transcriptionFilled = ref(false)
const tags = ref<string[]>([])
const meanings = ref<DraftMeaning[]>([])
const tagDraft = ref('')
const showTags = ref(false)
const autoOpen = ref(false)

const saving = ref(false)
const filling = ref(false)
const formError = ref('')
const fillNote = ref('')
const duplicate = ref(false)

const wordInput = ref<HTMLInputElement | null>(null)
const tagInput = ref<HTMLInputElement | null>(null)
const transcriptionInput = ref<HTMLInputElement | null>(null)

/** Вміст форми без службових полів — для запитів і порівняння «чи є зміни». */
const plainMeanings = () =>
  meanings.value.map(({ translation, definition, definitionTranslation }) => ({
    translation,
    definition,
    definitionTranslation,
  }))
const snapshot = () =>
  JSON.stringify({
    word: word.value.trim(),
    transcription: transcription.value.trim(),
    tags: tags.value,
    meanings: plainMeanings().filter((m) => m.translation.trim() || m.definition.trim() || m.definitionTranslation.trim()),
  })
let initial = ''

function fill(card: Card | null | undefined) {
  word.value = card?.word ?? props.initialWord ?? ''
  transcription.value = card?.transcription ?? ''
  // Нове слово: поле відкрите, якщо його так лишили минулого разу.
  showTranscription.value = !!transcription.value || (!card && formFields.transcription)
  transcriptionFilled.value = false
  tags.value = card ? [...card.tags] : []
  meanings.value = (card?.meanings ?? []).map((m) => ({
    ...blank(),
    translation: m.translation ?? '',
    definition: m.definition ?? '',
    definitionTranslation: m.definitionTranslation ?? '',
  }))
  showTags.value = tags.value.length > 0 || (!card && formFields.tags)
  tagDraft.value = ''
  formError.value = ''
  fillNote.value = ''
  duplicate.value = false
  initial = snapshot()
}
fill(props.card)

/** Нова форма — «чи є що очищати»; редагування — «чи відрізняється від збереженого». */
const dirty = computed(() =>
  editing.value
    ? snapshot() !== initial || !!tagDraft.value.trim()
    : word.value !== (props.initialWord ?? '') || !!tagDraft.value || tags.value.length > 0 || meanings.value.length > 0 || !!transcription.value,
)

watch(word, () => {
  duplicate.value = false
})

// ---------- Автозаповнення ----------

/** Без Gemini його джерела не працюють — для запиту вважаємо їх ручними. */
const effective = computed(() => {
  const fix = (s: Source): Source => (s === 'gemini' && !props.geminiReady ? 'manual' : s)
  return {
    translation: fix(sources.translation),
    definition: fix(sources.definition),
    definitionTranslation: fix(sources.definitionTranslation),
  }
})
const canFill = computed(
  () => !!word.value.trim() && Object.values(effective.value).some((s) => s !== 'manual') && !filling.value && !saving.value,
)

const SOURCE_ROWS: { key: SourceField; label: string; options: Source[] }[] = [
  { key: 'translation', label: 'Переклад слова', options: ['manual', 'gemini'] },
  { key: 'definition', label: 'Визначення', options: ['manual', 'gemini', 'dictionary'] },
  { key: 'definitionTranslation', label: 'Переклад визначення', options: ['manual', 'gemini'] },
]
const SOURCE_NAMES: Record<Source, string> = { manual: 'Вручну', gemini: 'Gemini', dictionary: 'Словник' }
/** Те саме в середині речення: у підсумку налаштувань і біля підпису поля. */
const SOURCE_INLINE: Record<Source, string> = { manual: 'вручну', gemini: 'Gemini', dictionary: 'словник' }

const summary = computed(() => {
  const e = effective.value
  const count = sources.count > 1 ? `до ${sources.count}` : 'одне значення'
  return [
    { label: 'Переклад', value: SOURCE_INLINE[e.translation] },
    { label: 'Визначення', value: e.definition === 'manual' ? 'вручну' : `${SOURCE_INLINE[e.definition]}, ${count}` },
    { label: 'Переклад визначення', value: SOURCE_INLINE[e.definitionTranslation] },
  ]
})

/** Що написати на місці поля, поки воно заповнюється; null — поле не чіпаємо. */
const waitText = computed<Record<SourceField, string | null>>(() => {
  const e = effective.value
  const ask = (s: Source) => (s === 'gemini' ? 'Питаю Gemini…' : s === 'dictionary' ? 'Шукаю в словнику…' : null)
  return {
    translation: ask(e.translation),
    definition: ask(e.definition),
    definitionTranslation:
      e.definitionTranslation === 'gemini' ? (e.definition === 'manual' ? 'Питаю Gemini…' : 'Чекаю на визначення…') : null,
  }
})

/**
 * Значення на екрані. Під час автозаповнення: якщо визначення підбираються
 * заново — один блок очікування, інакше — наявні блоки, де чекають лише поля Gemini.
 */
const waitBlank = blank()
const shownMeanings = computed(() => {
  if (!filling.value) return meanings.value
  if (!meanings.value.length) return [waitBlank]
  return effective.value.definition === 'manual' ? meanings.value : meanings.value.slice(0, 1)
})

async function autofill() {
  if (!canFill.value) return
  const asked = { ...effective.value }
  filling.value = true
  formError.value = ''
  fillNote.value = ''
  try {
    const { data } = await http.post<AutofillResponse>('/cards/autofill', {
      word: word.value.trim(),
      transcription: transcription.value.trim() || undefined,
      meanings: plainMeanings(),
      sources: asked,
      count: sources.count,
    })
    // Позначка джерела — лише там, де поле справді прийшло звідти: при
    // частковому заповненні (ліміт Gemini) data.model порожній.
    const from = (field: SourceField, value: string | null): FilledBy | undefined => {
      const s = asked[field]
      if (!value || s === 'manual') return undefined
      return s === 'gemini' && !data.model ? undefined : s
    }
    meanings.value = data.meanings.map((m) => {
      const src: DraftMeaning['src'] = {}
      for (const field of ['translation', 'definition', 'definitionTranslation'] as const) {
        const by = from(field, m[field])
        if (by) src[field] = by
      }
      return {
        ...blank(),
        translation: m.translation ?? '',
        definition: m.definition ?? '',
        definitionTranslation: m.definitionTranslation ?? '',
        src,
      }
    })
    if (data.transcription && !transcription.value.trim()) {
      transcription.value = data.transcription
      showTranscription.value = true
      transcriptionFilled.value = true
    }
    if (data.warning) formError.value = data.warning
    else fillNote.value = 'Заповнено. Перечитай і поправ, якщо треба.'
  } catch (e) {
    formError.value = apiError(e)
  } finally {
    filling.value = false
  }
}

// ---------- Значення й теги ----------

/** Поле поправили руками — позначка «звідки взято» більше не правда. */
function touched(m: DraftMeaning, field: SourceField) {
  delete m.src[field]
}
function addMeaning() {
  if (meanings.value.length < MAX_MEANINGS) meanings.value.push(blank())
}

function addTag() {
  const parts = tagDraft.value.split(',').map((t) => t.trim().toLowerCase().slice(0, 30)).filter(Boolean)
  for (const t of parts) if (!tags.value.includes(t) && tags.value.length < MAX_TAGS) tags.value.push(t)
  tagDraft.value = ''
}
function toggleTag(t: string) {
  const i = tags.value.indexOf(t)
  if (i >= 0) tags.value.splice(i, 1)
  else if (tags.value.length < MAX_TAGS) tags.value.push(t)
}
function onTagKeydown(e: KeyboardEvent) {
  if (e.ctrlKey || e.metaKey) return
  if (e.key === 'Enter' || e.key === ',') {
    e.preventDefault()
    addTag()
  } else if (e.key === 'Backspace' && !tagDraft.value) {
    tags.value.pop()
  }
}
async function openTranscription() {
  showTranscription.value = true
  if (!editing.value) formFields.transcription = true
  await nextTick()
  transcriptionInput.value?.focus()
}
/** Сховати поле у формі нового слова — і більше не відкривати його саме. */
function closeTranscription() {
  transcription.value = ''
  transcriptionFilled.value = false
  showTranscription.value = false
  formFields.transcription = false
}
function closeTags() {
  tags.value = []
  tagDraft.value = ''
  showTags.value = false
  formFields.tags = false
}
async function openTags() {
  showTags.value = true
  if (!editing.value) formFields.tags = true
  await nextTick()
  tagInput.value?.focus()
}
const suggestedTags = computed(() => props.allTags.filter((t) => !tags.value.includes(t)))

// ---------- Збереження ----------

const canSave = computed(() => !!word.value.trim() && !saving.value && !filling.value && !duplicate.value)

async function focusWord() {
  await nextTick()
  wordInput.value?.focus()
}

async function reset() {
  fill(props.card)
  await focusWord()
}

async function submit() {
  if (!canSave.value) return
  addTag()
  saving.value = true
  formError.value = ''
  try {
    const body = {
      word: word.value.trim(),
      transcription: transcription.value.trim(),
      tags: tags.value,
      meanings: plainMeanings(),
    }
    const { data } = props.card
      ? await http.patch<Card>(`/cards/${props.card.id}`, body)
      : await http.post<Card>('/cards', body)
    if (props.card) {
      initial = snapshot()
    } else {
      fill(null)
      void focusWord()
    }
    emit('saved', data)
  } catch (e) {
    if (axios.isAxiosError(e) && e.response?.status === 409) duplicate.value = true
    else formError.value = apiError(e)
  } finally {
    saving.value = false
  }
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
    e.preventDefault()
    void submit()
  }
}
/** Enter у полі слова заповнює картку. У вікні редагування — ні: там він затер би вже збережений опис. */
function onWordEnter() {
  if (!editing.value) void autofill()
}

defineExpose({ submit, reset, focusWord, dirty, canSave, saving, filling })
</script>

<template>
  <div class="word-form" @keydown="onKeydown">
    <div class="word-row">
      <label class="lbl">
        <span>Слово англійською</span>
        <input
          ref="wordInput" v-model="word" class="field field-word" :class="{ bad: duplicate }"
          maxlength="100" placeholder="напр. reluctant" autocomplete="off" autocapitalize="off" spellcheck="false"
          :aria-invalid="duplicate || undefined"
          @keydown.enter.exact.prevent="onWordEnter"
        />
      </label>
      <button type="button" class="btn" :disabled="!canFill" @click="autofill">
        {{ filling ? 'Заповнюю…' : 'Заповнити' }}
      </button>
    </div>

    <label v-if="showTranscription" class="lbl transcription">
      <span>Транскрипція<span v-if="transcriptionFilled" class="src">словник</span></span>
      <input
        ref="transcriptionInput" v-model="transcription" class="field" maxlength="100" placeholder="напр. /rɪˈlʌktənt/"
        autocomplete="off" autocapitalize="off" spellcheck="false" :disabled="filling"
        @input="transcriptionFilled = false"
      />
    </label>

    <div v-if="duplicate" class="row">
      <p class="err" role="alert">Слово вже є в пулі.</p>
      <button v-if="!editing" type="button" class="btn btn-sm" @click="emit('edit-existing', word)">{{ existingLabel ?? 'Редагувати його' }}</button>
    </div>
    <p v-if="formError" class="err" role="alert">{{ formError }}</p>
    <p v-if="fillNote" class="ok">{{ fillNote }}</p>
    <p v-if="!geminiReady" class="hint">Gemini недоступний для цього акаунта. Працюють словник і ручний ввід.</p>

    <details class="auto" :class="{ off: filling }" :open="autoOpen" @toggle="autoOpen = ($event.target as HTMLDetailsElement).open">
      <summary>
        <svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2z" /></svg>
        <span class="auto-sum">
          <span v-for="s in summary" :key="s.label">{{ s.label }}: <b>{{ s.value }}</b></span>
        </span>
        <svg class="i caret" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 9l7 7 7-7" /></svg>
      </summary>
      <div class="auto-body">
        <template v-for="row in SOURCE_ROWS" :key="row.key">
          <div class="auto-line">
            <span>{{ row.label }}</span>
            <div class="row">
              <button
                v-for="opt in row.options" :key="opt" type="button" class="chip"
                :class="{ on: effective[row.key] === opt }"
                :disabled="opt === 'gemini' && !geminiReady"
                :aria-pressed="effective[row.key] === opt"
                @click="sources[row.key] = opt"
              >{{ SOURCE_NAMES[opt] }}</button>
            </div>
          </div>
          <div v-if="row.key === 'definition' && effective.definition !== 'manual'" class="auto-line">
            <span>Скільки значень підібрати</span>
            <div class="row">
              <button
                v-for="n in 3" :key="n" type="button" class="chip n"
                :class="{ on: sources.count === n }" :aria-pressed="sources.count === n"
                @click="sources.count = n"
              >{{ n }}</button>
            </div>
          </div>
        </template>
      </div>
    </details>

    <div v-for="(m, i) in shownMeanings" :key="m.key" class="mean" :aria-busy="filling || undefined">
      <span class="mean-n" aria-hidden="true">{{ i + 1 }}</span>
      <div class="top">
        <label class="lbl">
          <span>Переклад слова<span v-if="m.src.translation" class="src">{{ SOURCE_INLINE[m.src.translation] }}</span></span>
          <div v-if="filling && waitText.translation" class="field wait-line">{{ waitText.translation }}</div>
          <input
            v-else v-model="m.translation" class="field" maxlength="200" placeholder="українською"
            :disabled="filling" @input="touched(m, 'translation')"
          />
        </label>
        <button
          v-if="meanings.length > 1 && !filling" type="button" class="icon-btn del"
          :aria-label="`Прибрати значення ${i + 1}`" :title="`Прибрати значення ${i + 1}`"
          @click="meanings.splice(i, 1)"
        >
          <svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
      </div>
      <label class="lbl">
        <span>Визначення<span v-if="m.src.definition" class="src">{{ SOURCE_INLINE[m.src.definition] }}</span></span>
        <div v-if="filling && waitText.definition" class="field wait-line tall">{{ waitText.definition }}</div>
        <textarea
          v-else v-model="m.definition" class="field" rows="2" maxlength="1000" placeholder="англійською" spellcheck="false"
          :disabled="filling" @input="touched(m, 'definition')"
        />
      </label>
      <label class="lbl">
        <span>Переклад визначення<span v-if="m.src.definitionTranslation" class="src">{{ SOURCE_INLINE[m.src.definitionTranslation] }}</span></span>
        <div v-if="filling && waitText.definitionTranslation" class="field wait-line tall">{{ waitText.definitionTranslation }}</div>
        <textarea
          v-else v-model="m.definitionTranslation" class="field" rows="2" maxlength="1000" placeholder="українською"
          :disabled="filling" @input="touched(m, 'definitionTranslation')"
        />
      </label>
    </div>

    <div v-if="!filling && (meanings.length < MAX_MEANINGS || !showTags || !showTranscription || !editing)" class="row">
      <button v-if="meanings.length < MAX_MEANINGS" type="button" class="chip add" @click="addMeaning">
        {{ meanings.length ? '+ ще одне значення' : '+ описати вручну' }}
      </button>
      <button v-if="!showTranscription" type="button" class="chip add" @click="openTranscription">+ транскрипція</button>
      <button v-else-if="!editing" type="button" class="chip add" title="Сховати поле транскрипції" @click="closeTranscription">− транскрипція</button>
      <button v-if="!showTags" type="button" class="chip add" @click="openTags">+ теги</button>
      <button v-else-if="!editing" type="button" class="chip add" title="Сховати поле тегів" @click="closeTags">− теги</button>
    </div>

    <template v-if="showTags">
      <div class="lbl">
        <span>Теги</span>
        <div class="tag-box" @click.self="tagInput?.focus()">
          <button
            v-for="t in tags" :key="t" type="button" class="chip sm on"
            :aria-label="`Прибрати тег ${t}`" :title="`Прибрати тег «${t}»`" @click="toggleTag(t)"
          >{{ t }} ×</button>
          <input
            ref="tagInput" v-model="tagDraft" maxlength="60" aria-label="Новий тег" placeholder="новий тег…"
            autocapitalize="off"
            @keydown="onTagKeydown" @blur="addTag"
          />
        </div>
      </div>
      <div v-if="suggestedTags.length" class="row tag-pick">
        <button v-for="t in suggestedTags" :key="t" type="button" class="chip sm" :title="`Додати тег «${t}»`" @click="toggleTag(t)">{{ t }}</button>
      </div>
    </template>
  </div>
</template>

<style scoped>
.word-form { display: flex; flex-direction: column; gap: 14px; min-width: 0; }

/* Слово й кнопка «Заповнити» в один рядок */
.word-row { display: flex; gap: 12px; align-items: flex-end; }
.word-row .lbl { flex: 1; }
.word-row .btn { height: 56px; padding-left: 24px; padding-right: 24px; }
.transcription { max-width: 340px; }
.transcription .field { font-family: 'Noto Sans', 'Segoe UI', system-ui, sans-serif; }

/* Автозаповнення: рядок-підсумок, розгортається на місці */
.auto {
  border: 1px dashed var(--line); border-radius: 12px; background: rgba(34, 224, 255, 0.04);
  transition: border-color 0.18s, box-shadow 0.18s, opacity 0.18s;
}
.auto > summary {
  display: flex; align-items: center; gap: 12px; padding: 11px 14px; border-radius: 12px;
  font-size: 13px; line-height: 1.5; color: var(--ink-muted);
}
.auto > summary .i:first-child { color: var(--accent-2); }
.auto > summary b { font-weight: 700; color: var(--ink); }
.auto > summary .caret { margin-left: auto; transition: transform 0.18s; }
.auto[open] > summary .caret { transform: rotate(180deg); }
.auto:hover { border-color: var(--accent-2); box-shadow: 0 0 14px rgba(34, 224, 255, 0.18); }
.auto.off { opacity: 0.45; pointer-events: none; box-shadow: none; }
.auto-sum { display: flex; flex-wrap: wrap; gap: 2px 18px; }
.auto-body { display: flex; flex-direction: column; margin: 0 14px; padding: 4px 0 10px; border-top: 1px dashed var(--line-soft); }
.auto-line { display: flex; align-items: center; gap: 16px; min-height: 48px; }
.auto-line > span { flex: 0 0 200px; font-size: 14px; font-weight: 600; color: var(--ink-dim); }
.auto-line .row { gap: 8px; }
.auto-line .n { width: 40px; padding: 7px 0; }

/* Значення слова */
.mean {
  display: grid; grid-template-columns: 34px minmax(0, 1fr) minmax(0, 1fr); gap: 12px 14px; padding: 16px;
  border: 1.5px solid var(--line-soft); border-radius: 12px; background: rgba(10, 5, 24, 0.4);
}
.mean-n {
  grid-row: 1 / span 2; font-size: 26px; font-weight: 800; line-height: 1; padding-top: 28px;
  color: var(--accent-3); font-variant-numeric: tabular-nums;
}
.mean .top { grid-column: 2 / -1; display: flex; gap: 12px; align-items: flex-end; }
.mean .top .lbl { flex: 1; }
.mean .top .icon-btn { width: 44px; height: 44px; flex-basis: 44px; }
.src { font-weight: 600; letter-spacing: 0.02em; text-transform: none; color: var(--accent-2); margin-left: 6px; }
.wait-line { position: relative; overflow: hidden; color: var(--ink-muted); display: flex; align-items: center; min-height: 45px; }
.wait-line.tall { min-height: 68px; }
.wait-line::after {
  content: ''; position: absolute; left: 0; bottom: 0; height: 2px; width: 45%;
  background: linear-gradient(90deg, #22e0ff 0%, #a35bff 55%, #ff2d95 100%);
  box-shadow: 0 0 10px rgba(34, 224, 255, 0.6); animation: wait-run 1.4s linear infinite;
}
@keyframes wait-run { from { transform: translateX(-100%); } to { transform: translateX(230%); } }
@media (prefers-reduced-motion: reduce) { .wait-line::after { animation: none; width: 100%; } }

/* Теги: одне поле-коробка з чипсами всередині */
.tag-box {
  display: flex; flex-wrap: wrap; align-items: center; gap: 8px; min-height: 48px; padding: 7px 8px;
  border: 1.5px solid var(--line-soft); border-radius: 10px; background: rgba(10, 5, 24, 0.6); cursor: text;
  transition: border-color 0.18s, box-shadow 0.18s;
}
.tag-box:focus-within { border-color: var(--accent-2); box-shadow: 0 0 0 3px rgba(34, 224, 255, 0.12), 0 0 16px rgba(34, 224, 255, 0.25); }
.tag-box input { flex: 1; min-width: 110px; padding: 6px; border: none; outline: none; background: none; color: var(--ink); font-size: 14px; }
.tag-box input::placeholder { color: var(--ink-faint); }
.tag-pick { gap: 8px; }

@media (max-width: 720px) {
  .word-row { flex-direction: column; align-items: stretch; }
  .word-row .lbl { flex: none; }
  .word-row .btn { height: 48px; }
  .auto > summary { align-items: flex-start; }
  .auto-sum { flex-direction: column; }
  .auto-line { flex-direction: column; align-items: flex-start; gap: 8px; padding: 10px 0; }
  .auto-line > span { flex: none; }
  .auto-line .n { width: 44px; }
  .mean { grid-template-columns: minmax(0, 1fr); padding: 14px; gap: 12px; }
  .mean-n { display: none; }
  .mean .top { grid-column: 1; }
  .tag-box input { font-size: 16px; min-height: 32px; }
}
</style>
