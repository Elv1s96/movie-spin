<script setup lang="ts">
// Гра на повторення слів із пулу карток. Слова додаються на сторінці
// CardsView.vue; вибір наступного слова й перевірка відповіді — у lib/cards.ts.
// Картка — «кадр плівки»: стан відповіді видно з кольору перфорації.
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue'
import { http, apiError } from '../api/http'
import AppHeader from '../components/AppHeader.vue'
import CardReel from '../components/CardReel.vue'
import CardSenses from '../components/CardSenses.vue'
import '../cards.css'
import {
  LEARNED_BOX,
  MAX_BOX,
  TYPING_MODES,
  checkAnswer,
  isPlayable,
  maskParts,
  pickNext,
  promptText,
  type Card,
  type GameMode,
  type Pick,
} from '../lib/cards'

const MODE_KEY = 'spin_cards_mode'
/** Слова, довші за це, малюємо меншим кеглем (.gword.long). */
const LONG_WORD = 16

const MODES: { key: GameMode; label: string; hint: string }[] = [
  { key: 'word', label: 'Лише слово', hint: 'Показує слово — згадай значення й гортай далі.' },
  { key: 'full', label: 'Слово з описом', hint: 'Показує слово разом із перекладом і визначенням.' },
  { key: 'definition', label: 'Визначення → слово', hint: 'Показує визначення — впиши слово англійською.' },
  { key: 'translation', label: 'Переклад → слово', hint: 'Показує український переклад — впиши слово англійською.' },
  { key: 'mixed', label: 'Визначення або переклад → слово', hint: 'Щоразу випадково показує визначення або переклад — впиши слово англійською.' },
]

interface Result {
  ok: boolean
  skipped: boolean
  /** Що було вписано — для рядка «Ти написав». */
  typed: string
  /** Рівень слова до відповіді: зміну показуємо, порівнявши з відповіддю сервера. */
  prevBox: number
}

const cards = ref<Card[]>([])
const loading = ref(true)
const loadFailed = ref(false)
const error = ref('')

const savedMode = localStorage.getItem(MODE_KEY) as GameMode | null
const mode = ref<GameMode>(MODES.some((m) => m.key === savedMode) ? savedMode! : 'word')
const gameTags = ref<string[]>([])
const current = ref<Pick | null>(null)
const answer = ref('')
const result = ref<Result | null>(null)
const revealed = ref(false)
const reviewing = ref(false)
const session = reactive({ right: 0, total: 0 })
const answerInput = ref<HTMLInputElement | null>(null)
const nextBtn = ref<HTMLButtonElement | null>(null)

const allTags = computed(() =>
  [...new Set(cards.value.flatMap((c) => c.tags))].sort((a, b) => a.localeCompare(b, 'uk')),
)
const typing = computed(() => TYPING_MODES.includes(mode.value))
const asking = computed(() => typing.value && !result.value)
const gamePool = computed(() =>
  cards.value.filter((c) => !gameTags.value.length || gameTags.value.some((t) => c.tags.includes(t))),
)
/** Що питаємо в цій картці: у змішаному режимі — визначення або переклад. */
const ask = computed(() => current.value?.ask ?? mode.value)
const currentMeaning = computed(() => current.value?.card.meanings[current.value.meaningIndex] ?? null)
/** Визначення-питання, порізане на текст і пропуски на місці самого слова. */
const definitionParts = computed(() => {
  if (!current.value || !currentMeaning.value) return []
  return maskParts(promptText(currentMeaning.value, 'definition') ?? '', current.value.card.word)
})
/** Переклади-питання: усі значення слова, щоб відповідь була однозначною. */
const translations = computed(() => {
  const all = current.value?.card.meanings.flatMap((m) => (m.translation?.trim() ? [m.translation.trim()] : [])) ?? []
  return [...new Set(all)]
})
/** Опис: завжди в режимі «з описом», за кнопкою — в «лише слово», після відповіді — у режимах із вводом. */
const showDetails = computed(() => mode.value === 'full' || revealed.value || !!result.value)
/** Практика поза розкладом: слову ще не настав строк. */
const practice = computed(() => typing.value && !!current.value && !current.value.due)

const cardState = computed(() => {
  const r = result.value
  if (!r) return ''
  return r.ok ? 'is-right' : r.skipped ? 'is-skip' : 'is-wrong'
})
/** Підпис рівня; після відповіді — зміна рівня, якщо сервер його справді змінив. */
const level = computed(() => {
  const box = current.value?.card.box ?? 0
  const r = result.value
  if (r && r.prevBox !== box) {
    const learnedNow = box >= LEARNED_BOX && r.prevBox < LEARNED_BOX
    return {
      text: `Рівень ${r.prevBox} → ${box}${learnedNow ? ', слово вивчено' : ''}`,
      cls: r.ok ? 'up' : r.skipped ? '' : 'down',
    }
  }
  return { text: box >= LEARNED_BOX ? `Вивчено, рівень ${box} з ${MAX_BOX}` : `Рівень ${box} з ${MAX_BOX}`, cls: '' }
})

/** Порожній стан: що сталося і які кнопки справді допоможуть. */
const idle = computed(() => {
  const none = { add: false, retry: false, allTags: false, wordMode: false }
  if (loading.value) return { ...none, title: 'Завантаження…', note: '' }
  if (loadFailed.value) return { ...none, retry: true, title: 'Не вдалося завантажити слова', note: error.value }
  if (!cards.value.length) {
    return { ...none, add: true, title: 'У пулі ще немає слів', note: 'Додай перше — і воно одразу з’явиться тут як нове.' }
  }
  const tags = gameTags.value
  if (!typing.value) {
    return { ...none, allTags: true, title: 'Немає слів із цими тегами', note: 'Серед вибраних тегів зараз немає жодного слова.' }
  }
  const label = MODES.find((m) => m.key === mode.value)?.label
  const needs =
    mode.value === 'definition' ? 'визначенням англійською'
    : mode.value === 'translation' ? 'перекладом українською'
    : 'визначенням англійською або перекладом українською'
  const where = !tags.length ? 'У пулі' : tags.length === 1 ? `З тегом «${tags[0]}»` : 'З вибраними тегами'
  return {
    ...none,
    // «Усі теги» допоможе, лише якщо без фільтра для цього режиму є слова.
    allTags: tags.length > 0 && cards.value.some((c) => isPlayable(c, mode.value)),
    wordMode: gamePool.value.length > 0,
    title: 'Немає слів для цього режиму',
    note: `«${label}» бере лише слова з ${needs}. ${where} таких поки немає.`,
  }
})

async function load() {
  loading.value = true
  loadFailed.value = false
  error.value = ''
  try {
    cards.value = (await http.get<Card[]>('/cards')).data
  } catch (e) {
    loadFailed.value = true
    error.value = apiError(e)
  } finally {
    loading.value = false
  }
  void next()
}

async function next() {
  const lastId = current.value?.card.id ?? null
  current.value = pickNext(gamePool.value, mode.value, new Date(), lastId)
  answer.value = ''
  result.value = null
  revealed.value = false
  await nextTick()
  if (typing.value) answerInput.value?.focus()
  else nextBtn.value?.focus()
}

async function reveal() {
  revealed.value = true
  // Кнопка «Показати опис» зникає — фокус не має загубитися.
  await nextTick()
  nextBtn.value?.focus()
}

async function submit(skipped = false) {
  const pick = current.value
  if (!pick || result.value || reviewing.value) return
  if (!skipped && !answer.value.trim()) {
    answerInput.value?.focus()
    return
  }
  const ok = !skipped && checkAnswer(answer.value, pick, pick.ask, cards.value)
  result.value = { ok, skipped, typed: answer.value.trim(), prevBox: pick.card.box }
  session.total++
  if (ok) session.right++
  reviewing.value = true
  error.value = ''
  // Фокус на «Далі» одразу, не чекаючи сервера: Enter веде до наступного слова.
  void nextTick(() => nextBtn.value?.focus())
  try {
    const { data } = await http.post<Card>(`/cards/${pick.card.id}/review`, { correct: ok })
    const i = cards.value.findIndex((c) => c.id === data.id)
    if (i >= 0) cards.value[i] = data
    // Показуємо вже оновлений рівень на картці, що на екрані.
    if (current.value?.card.id === data.id) current.value = { ...current.value, card: data }
  } catch (e) {
    error.value = apiError(e)
  } finally {
    reviewing.value = false
  }
}

function toggleGameTag(t: string) {
  const i = gameTags.value.indexOf(t)
  if (i >= 0) gameTags.value.splice(i, 1)
  else gameTags.value.push(t)
}

watch(mode, (v) => {
  localStorage.setItem(MODE_KEY, v)
  session.right = 0
  session.total = 0
  current.value = null
  void next()
})
watch(gameTags, () => { current.value = null; void next() }, { deep: true })

onMounted(load)
</script>

<template>
  <div class="page">
    <AppHeader />

    <main class="gwrap cards-ui">
      <div class="ghead">
        <div class="head"><div class="eyebrow">Картки</div><h1>Гра</h1></div>
        <div class="gsets">
          <div class="modes" role="group" aria-label="Режим">
            <button
              v-for="m in MODES" :key="m.key" class="chip" :class="{ on: mode === m.key && cards.length > 0 }"
              :aria-pressed="mode === m.key" :title="m.hint" :disabled="!cards.length" @click="mode = m.key"
            >{{ m.label }}</button>
          </div>
          <div v-if="allTags.length" class="gtags" role="group" aria-label="Теги">
            <button class="chip sm" :class="{ on: !gameTags.length }" :aria-pressed="!gameTags.length" @click="gameTags = []">усі</button>
            <button
              v-for="t in allTags" :key="t" class="chip sm" :class="{ on: gameTags.includes(t) }"
              :aria-pressed="gameTags.includes(t)" @click="toggleGameTag(t)"
            >{{ t }}</button>
          </div>
        </div>
      </div>

      <p v-if="error && !loadFailed" class="err gerr" role="alert">{{ error }}</p>

      <div v-if="practice" class="practice">
        <span aria-hidden="true"><CardReel :level="MAX_BOX" :size="34" /></span>
        <p class="note">
          <b>На сьогодні все повторено.</b>
          Далі — практика поза розкладом: рівень не росте, але помилка його скидає.
        </p>
      </div>

      <div class="deck">
        <article v-if="!current" class="gcard is-idle">
          <div class="gmid">
            <span aria-hidden="true"><CardReel :level="0" :size="96" /></span>
            <h2 class="gidle-title">{{ idle.title }}</h2>
            <p v-if="idle.note" class="note gidle-note">{{ idle.note }}</p>
          </div>
          <div class="gfoot">
            <div class="row">
              <router-link v-if="idle.add" class="btn btn-primary" :to="{ name: 'cards' }">Додати слово</router-link>
              <button v-if="idle.retry" class="btn btn-primary" @click="load">Спробувати ще раз</button>
              <button v-if="idle.allTags" class="btn btn-primary" @click="gameTags = []">Усі теги</button>
              <button v-if="idle.wordMode" class="btn" :class="{ 'btn-primary': !idle.allTags }" @click="mode = 'word'">Лише слово</button>
            </div>
          </div>
        </article>

        <article v-else class="gcard" :class="cardState">
          <div class="gtop">
            <CardReel :level="current.card.box" :lost="!!result && !result.ok && !result.skipped" />
            <span :class="level.cls">{{ level.text }}</span>
            <span v-if="typing" class="score"><b>{{ session.right }}</b> з {{ session.total }} правильно</span>
          </div>

          <div class="gmid" :class="{ gres: showDetails }">
            <template v-if="result">
              <div class="verdict" role="status">
                <template v-if="result.ok">
                  <span class="mark"><svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12.5l5.5 5.5L20 7" /></svg></span>Правильно
                </template>
                <template v-else-if="result.skipped">Ось відповідь</template>
                <template v-else>
                  <span class="mark"><svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg></span>Неправильно
                </template>
              </div>
              <p v-if="!result.ok && !result.skipped" class="wrote">Ти написав: <s>{{ result.typed }}</s></p>
            </template>

            <template v-if="asking">
              <span class="eyebrow">{{ ask === 'definition' ? 'Визначення' : 'Переклад' }}</span>
              <p v-if="ask === 'definition'" class="gask" lang="en">
                <template v-for="(part, i) in definitionParts" :key="i">
                  <span v-if="part.masked" class="mask" role="img" aria-label="сховане слово" />
                  <template v-else>{{ part.text }}</template>
                </template>
              </p>
              <ol v-else-if="translations.length > 1" class="gasks">
                <li v-for="(t, i) in translations" :key="t" :data-n="i + 1">{{ t }}</li>
              </ol>
              <p v-else class="gask big">{{ translations[0] }}</p>
            </template>
            <h2 v-else class="gword" :class="{ long: current.card.word.length > LONG_WORD }" lang="en">{{ current.card.word }}</h2>
            <p v-if="!asking && current.card.transcription" class="gipa">{{ current.card.transcription }}</p>

            <template v-if="showDetails">
              <CardSenses v-if="current.card.meanings.length" :meanings="current.card.meanings" />
              <p v-else class="note">Опису ще немає.</p>
            </template>
          </div>

          <form v-if="asking" class="gfoot" @submit.prevent="submit()">
            <label class="lbl">
              <span>Слово англійською</span>
              <input
                ref="answerInput" v-model="answer" class="field field-word"
                autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false"
              />
            </label>
            <div class="row">
              <button class="btn btn-primary" type="submit">Перевірити</button>
              <button class="btn btn-ghost" type="button" @click="submit(true)">Не знаю</button>
            </div>
          </form>
          <div v-else class="gfoot">
            <div class="row">
              <button v-if="mode === 'word' && !revealed" class="btn" @click="reveal">Показати опис</button>
              <button ref="nextBtn" class="btn btn-primary" @click="next">Далі</button>
            </div>
          </div>
        </article>
      </div>
    </main>
  </div>
</template>

<style scoped>
.page { min-height: 100vh; }

/* Шапка сторінки: заголовок, режими й теги */
.gwrap { max-width: 980px; margin: 0 auto; padding: 28px 32px 48px; display: flex; flex-direction: column; gap: 24px; }
.ghead { display: flex; align-items: flex-end; gap: 16px 24px; justify-content: space-between; flex-wrap: wrap; }
.head h1 { font-size: 30px; margin-top: 8px; color: var(--accent-2); text-shadow: 0 0 18px rgba(34, 224, 255, 0.4); }
.gsets { display: flex; flex-direction: column; align-items: flex-end; gap: 10px; min-width: 0; margin-left: auto; }
.modes, .gtags { display: flex; gap: 8px; flex-wrap: wrap; justify-content: flex-end; }
.gerr { width: 100%; max-width: 760px; margin: 0 auto; }
.practice {
  display: flex; align-items: center; gap: 14px; width: 100%; max-width: 760px; margin: 0 auto; padding: 12px 16px;
  border: 1px dashed var(--line); border-radius: 12px; background: rgba(34, 224, 255, 0.04);
}
.practice > span { display: flex; }
.practice b { color: var(--ink); }

/* Картка гри: кадр плівки поверх стосу наступних.
   Стан — клас на .gcard: (нічого) | is-right | is-wrong | is-skip | is-idle */
.deck { position: relative; width: 100%; max-width: 760px; margin: 0 auto; padding-bottom: 26px; }
.deck::before, .deck::after {
  content: ''; position: absolute; height: 80px;
  border: 1.5px solid var(--line); border-radius: 22px; background: #120b27;
}
.deck::before { left: 40px; right: 40px; bottom: 0; opacity: 0.55; }
.deck::after { left: 20px; right: 20px; bottom: 13px; }
.gcard {
  --perf: #46337c; --glow: rgba(163, 91, 255, 0.5); --edge: rgba(163, 91, 255, 0.6); --wash: rgba(163, 91, 255, 0.2);
  position: relative; z-index: 1; display: flex; flex-direction: column; min-height: 480px; padding: 24px 58px 28px;
  border: 1.5px solid var(--edge); border-radius: 22px;
  background:
    radial-gradient(80% 70% at 50% 0%, var(--wash) 0%, rgba(163, 91, 255, 0) 100%),
    linear-gradient(180deg, #1c1540 0%, #100826 100%);
  box-shadow: 0 0 44px -10px var(--glow), 0 24px 60px rgba(0, 0, 0, 0.6);
  transition: border-color 0.18s, box-shadow 0.18s;
}
.gcard::before, .gcard::after {
  content: ''; position: absolute; top: 24px; bottom: 24px; width: 10px; filter: drop-shadow(0 0 5px var(--perf));
  background:
    radial-gradient(circle at 5px 9px, var(--perf) 4.4px, transparent 5px) 0 0 / 10px 26px round,
    radial-gradient(circle at 5px 17px, var(--perf) 4.4px, transparent 5px) 0 0 / 10px 26px round,
    linear-gradient(180deg, transparent 9px, var(--perf) 9px 17px, transparent 17px) 0 0 / 10px 26px round;
  background-repeat: repeat round;
}
.gcard::before { left: 20px; }
.gcard::after { right: 20px; }
.gcard.is-right { --perf: #39ffa8; --glow: rgba(57, 255, 168, 0.75); --edge: #39ffa8; --wash: rgba(57, 255, 168, 0.16); }
.gcard.is-wrong { --perf: #ff4d6d; --glow: rgba(255, 77, 109, 0.75); --edge: #ff4d6d; --wash: rgba(255, 77, 109, 0.16); }
.gcard.is-skip { --perf: #ff7a45; --glow: rgba(255, 122, 69, 0.55); --edge: #ff7a45; --wash: rgba(255, 122, 69, 0.13); }
.gcard.is-idle { --perf: #2a1f4d; --glow: rgba(163, 91, 255, 0.25); --edge: var(--line); --wash: rgba(163, 91, 255, 0.1); }
/* перфорація «запалюється» знизу вгору за 0.3 с — єдина анімація картки */
.gcard.is-right::before, .gcard.is-right::after,
.gcard.is-wrong::before, .gcard.is-wrong::after { animation: light 0.3s ease-out; }
@keyframes light { from { clip-path: inset(100% -10px 0 -10px); } to { clip-path: inset(0 -10px 0 -10px); } }
@media (prefers-reduced-motion: reduce) { .gcard::before, .gcard::after { animation: none !important; } }

.gtop { display: flex; align-items: center; gap: 12px; min-height: 52px; font-size: 13px; font-weight: 600; color: var(--ink-dim); }
.gtop .reel { --s: 52px; }
.gtop .up { color: var(--accent-4); }
.gtop .down { color: var(--danger); }
.gtop .score { margin-left: auto; color: var(--ink-muted); font-variant-numeric: tabular-nums; white-space: nowrap; }
.gtop .score b { font-size: 18px; font-weight: 800; color: var(--ink); }

.gmid {
  flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 18px;
  padding: 22px 0; text-align: center; min-width: 0;
}
.gmid > span { display: flex; }
.gword {
  font-size: 60px; font-weight: 800; line-height: 1.1; letter-spacing: -0.02em;
  text-wrap: balance; overflow-wrap: anywhere; text-shadow: 0 0 30px rgba(163, 91, 255, 0.7);
}
.gword.long { font-size: 42px; }
.gipa { margin-top: -8px; font: 500 18px/1.3 'Noto Sans', 'Segoe UI', system-ui, sans-serif; color: var(--ink-muted); overflow-wrap: anywhere; }
.gcard.is-right .gword { color: var(--accent-4); text-shadow: 0 0 30px rgba(57, 255, 168, 0.45); }
.gask { font-size: 25px; font-weight: 600; line-height: 1.4; text-wrap: balance; overflow-wrap: anywhere; }
.gask.big { font-size: 40px; font-weight: 800; line-height: 1.2; letter-spacing: -0.01em; text-shadow: 0 0 30px rgba(163, 91, 255, 0.7); }
.gasks { list-style: none; display: flex; flex-direction: column; gap: 10px; }
.gasks li { font-size: 28px; font-weight: 700; line-height: 1.25; overflow-wrap: anywhere; }
.gasks li::before { content: attr(data-n); font-size: 14px; font-weight: 800; color: #b888ff; margin-right: 12px; vertical-align: 6px; }
.mask {
  display: inline-block; width: 5em; height: 0.95em; vertical-align: -0.12em;
  border: 1.5px dashed var(--accent-2); border-radius: 8px; background: rgba(34, 224, 255, 0.08);
}
.gidle-title { font-size: 24px; }
.gidle-note { max-width: 400px; font-size: 14px; }

/* після відповіді або з відкритим описом: усе від верху, список значень на всю ширину */
.gres { justify-content: flex-start; gap: 14px; padding-top: 14px; }
.gres .gword { font-size: 48px; }
.gres .gword.long { font-size: 36px; }
.verdict {
  display: flex; align-items: center; justify-content: center; gap: 12px;
  font-size: 26px; font-weight: 800; color: var(--perf); text-shadow: 0 0 20px var(--glow);
}
.verdict .mark {
  width: 40px; height: 40px; border-radius: 50%; display: flex; align-items: center; justify-content: center;
  border: 2px solid var(--perf); box-shadow: 0 0 16px var(--glow);
}
.verdict .i { width: 20px; height: 20px; flex-basis: 20px; stroke-width: 3; }
.wrote { font-size: 15px; color: var(--ink-dim); overflow-wrap: anywhere; }
.wrote s { font-weight: 700; color: #ff7d94; text-decoration-thickness: 2px; }
.gcard :deep(.senses) { width: 100%; text-align: left; border-top: 1px dashed var(--line); }
.gcard :deep(.sense) { padding: 14px 0; grid-template-columns: 30px 1fr; }
.gcard :deep(.senses.one .sense) { grid-template-columns: 1fr; }
.gcard :deep(.sense b) { font-size: 18px; }
.gcard :deep(.sense p) { font-size: 15px; }
.gcard :deep(.sense p.ua) { font-size: 14px; color: #9d95cb; }

.gfoot { display: flex; flex-direction: column; align-items: center; gap: 14px; }
.gfoot .row { justify-content: center; }
.gfoot .lbl { width: 100%; align-items: center; }
.gfoot .field-word { width: 100%; max-width: 440px; height: 60px; text-align: center; font-size: 24px; }
.gfoot .btn { flex: 0 1 auto; min-width: 150px; padding-top: 14px; padding-bottom: 14px; }

@media (max-width: 720px) {
  .gwrap { padding: 20px 16px 28px; gap: 18px; }
  .ghead { flex-direction: column; align-items: stretch; flex-wrap: nowrap; gap: 14px; }
  .ghead .eyebrow { display: none; }
  .head h1 { margin: 0; font-size: 26px; }
  .gsets { align-items: stretch; margin-left: 0; }
  .modes { display: grid; grid-template-columns: 1fr 1fr; }
  .modes .chip { padding: 7px 4px; font-size: 12.5px; letter-spacing: -0.01em; }
  /* непарна остання кнопка режиму займає весь рядок */
  .modes .chip:last-child:nth-child(odd) { grid-column: 1 / -1; }
  /* теги гортаються вбік; запас згори й знизу — щоб не обрізати кільце фокуса */
  .gtags {
    flex-wrap: nowrap; justify-content: flex-start; overflow-x: auto;
    margin: -4px -16px; padding: 6px 16px; scrollbar-width: none;
  }
  .gtags::-webkit-scrollbar { display: none; }
  .gtags .chip { flex: 0 0 auto; }
  .practice { align-items: flex-start; }
  .gcard { min-height: 440px; padding: 18px 34px 22px; }
  .gcard::before { left: 11px; }
  .gcard::after { right: 11px; }
  .gtop { font-size: 12px; gap: 10px; }
  .gtop .reel { --s: 44px; }
  .gword { font-size: 40px; }
  .gword.long { font-size: 31px; }
  .gres .gword { font-size: 36px; }
  .gres .gword.long { font-size: 28px; }
  .gask { font-size: 19px; }
  .gask.big { font-size: 29px; }
  .gasks li { font-size: 22px; }
  .gfoot .row { width: 100%; flex-wrap: nowrap; }
  .gfoot .btn { flex: 1 1 auto; min-width: 0; padding-left: 12px; padding-right: 12px; letter-spacing: 0.06em; }
  .gfoot .field-word { font-size: 17px; padding: 0 14px; }
  .verdict { font-size: 22px; }
}
</style>
